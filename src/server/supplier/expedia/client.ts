import type { Prisma } from "@/generated/prisma/client";
import { removeNul } from "@/lib/strip-nul";
import { db } from "@/server/db";
import { forLog, maskQuery } from "@/server/supplier/mask";
import { TEST_BASE_URL, readExpediaConfig, type ExpediaConfig } from "./config";
import { authHeader } from "./signature";

// The one HTTP client for Expedia Rapid v3. It signs every call, sends the required headers,
// applies a timeout, retries an idempotent GET once on a 5xx or network failure, maps failures
// to typed errors, and writes every attempt to SupplierCallLog with personal data masked.
// Error messages carry only the status: never the shared secret or a response body (which
// can hold guest data).

export class SupplierError extends Error {
  readonly status: number | null;
  constructor(message: string, status: number | null = null) {
    super(message);
    this.name = new.target.name;
    this.status = status;
  }
}
export class SupplierAuthError extends SupplierError {}
// HTTP 429. retryAfterMs: how long Expedia asked us to wait (its Retry-After header), if it said.
export class SupplierRateLimited extends SupplierError {
  retryAfterMs: number | null = null;
}
export class SupplierRequestRejected extends SupplierError {}
export class SupplierUnavailable extends SupplierError {}
export class SupplierTimeout extends SupplierError {}
// A call that may have changed something at Expedia (POST/PUT/DELETE) ended without a clear
// answer: timeout, network error, 5xx, or a body that never arrived. The booking (or the
// cancellation) may exist, so callers must reconcile and never retry blindly.
export class SupplierOutcomeUnknown extends SupplierError {}
// Nothing reached the supplier: a check of our own failed first (a setting that is missing or
// wrong, the Test header guard, an invalid value). A definite "nothing happened": the booking
// service releases the hold at once instead of waiting for a check that can only find nothing.
export class SupplierNotSent extends SupplierError {}

// The settings for a call that changes something (book, cancel): a missing or wrong one means
// nothing was sent. The message names the setting, never its value.
export function readConfigOrNotSent(): ExpediaConfig {
  try {
    return readExpediaConfig();
  } catch (error) {
    throw new SupplierNotSent(error instanceof Error ? error.message : "The Expedia settings could not be read");
  }
}
// An answer larger than the limit: reading stops there, so one huge body cannot fill the memory
// of the app server.
export class SupplierResponseTooLarge extends SupplierError {}

export type RequestContext = {
  customerIp?: string; // the agent's IP, not ours
  userAgent?: string; // the agent's browser User-Agent
  sessionId?: string; // one value per agent session (Customer-Session-Id)
  test?: string; // Rapid "Test" header value; required outside production for non-GET calls
  logRef?: string; // the admin search the call is for: written on the log row, never sent
};

export type ExpediaRequest = {
  method: "GET" | "POST" | "PUT" | "DELETE";
  path: string; // e.g. "/properties/availability"
  query?: Record<string, string | number | boolean | (string | number)[] | undefined>;
  // A piece of query sent exactly as given, never encoded again: a link token ("token=…"), which
  // must go back byte for byte. The caller checks it first (isLinkToken in parse.ts). It is kept
  // out of `path`, so it never appears in an error message.
  rawQuery?: string;
  body?: unknown;
  context: RequestContext;
  timeoutMs: number;
  affiliateReferenceId?: string;
  // false for answers that hold a signed link or another secret: the log keeps the status only.
  logResponseBody?: boolean;
  // The most bytes of the answer (after unzipping) that are read; default MAX_RESPONSE_BYTES.
  maxResponseBytes?: number;
};

export const MAX_RESPONSE_BYTES = 50 * 1024 * 1024; // far above any real answer (250 hotels with every rate)

const FALLBACK_USER_AGENT = "Apolles/1.0";

function buildUrl(baseUrl: string, path: string, query: ExpediaRequest["query"], rawQuery = ""): string {
  // A path may already carry a query (a "next page" link from Expedia, kept exactly as given).
  const [pathOnly = "", given = ""] = path.split("?", 2);
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) params.append(key, String(item));
  }
  const search = [given, rawQuery, params.toString()].filter(Boolean).join("&");
  return `${baseUrl}${pathOnly}${search ? `?${search}` : ""}`;
}

// The next page from a Rapid Link header (RFC 5988): `<https://…/v3/regions?token=…>; rel="next"`.
// Returned as a path and query relative to the base URL, to be requested exactly as given. A link
// to another host or outside the API path is refused: the signed request must stay with Expedia.
export function nextFromLink(header: string | null, baseUrl: string): string | null {
  if (!header) return null;
  // Each link is `<url>; params`. The URL is read up to its closing ">", so a comma inside it
  // (a token, say) never splits it.
  const links = [...header.matchAll(/<([^>]*)>\s*((?:;[^,<]*)*)/g)];
  const next = links.find((m) => /(^|;)\s*rel="?([^";]*\s)?next(\s[^";]*)?"?\s*(;|$)/i.test(m[2] ?? ""));
  if (!next) {
    // A next relation we could not read must not be taken for "no more pages".
    if (/rel="?([^";]*\s)?next/i.test(header)) throw new SupplierError("Expedia next-page link could not be read");
    return null;
  }
  const base = new URL(baseUrl);
  let target: URL;
  try {
    target = new URL(next[1] ?? "", base);
  } catch {
    throw new SupplierError("Expedia next-page link could not be read");
  }
  if (target.origin !== base.origin || !target.pathname.startsWith(`${base.pathname}/`)) {
    throw new SupplierError("Expedia next-page link points outside the API");
  }
  return `${target.pathname.slice(base.pathname.length)}${target.search}`;
}

// "Retry-After: 30" (seconds) or an HTTP date → milliseconds from now; null when absent or unreadable.
function retryAfterMs(header: string | null): number | null {
  if (!header) return null;
  const wait = /^\d{1,6}$/.test(header.trim()) ? Number(header.trim()) * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(wait) && wait >= 0 ? wait : null;
}

// The body as text, read piece by piece and given up on past the limit.
async function readText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new SupplierResponseTooLarge(`Expedia answer is larger than ${maxBytes} bytes`);
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

async function readBody(response: Response, maxBytes: number): Promise<unknown> {
  const text = await readText(response, maxBytes);
  if (!text) return undefined;
  try {
    // NUL is removed from supplier text here, once, so no later write to Postgres fails on it.
    return JSON.parse(text, (_key, value: unknown) => (typeof value === "string" ? removeNul(value) : value));
  } catch {
    return { nonJsonBody: true, bytes: text.length };
  }
}

async function writeLog(entry: {
  method: string;
  path: string;
  status: number | null;
  durationMs: number;
  affiliateReferenceId: string | undefined;
  searchRef: string | undefined;
  requestBody: unknown;
  responseBody?: unknown;
  error?: "timeout" | "network" | "too_large";
}): Promise<string | null> {
  const requestBody = forLog(entry.requestBody) as Prisma.InputJsonValue | undefined;
  const responseBody = forLog(entry.responseBody) as Prisma.InputJsonValue | undefined;
  try {
    const row = await db.supplierCallLog.create({
      data: {
        supplier: "expedia",
        method: entry.method,
        path: entry.path,
        status: entry.status,
        durationMs: entry.durationMs,
        affiliateReferenceId: entry.affiliateReferenceId ?? null,
        searchRef: entry.searchRef ?? null,
        ...(requestBody !== undefined ? { requestBody } : {}),
        ...(responseBody !== undefined ? { responseBody } : {}),
        error: entry.error ?? null,
      },
      select: { id: true },
    });
    return row.id;
  } catch {
    // A failed log write must never fail the supplier call (or hide its result).
    console.error("supplier log write failed");
    return null;
  }
}

// Records the names of response fields the adapter did not know (and dropped).
// Array indices are removed and names de-duplicated first, so one new field repeated across
// 250 properties takes one slot instead of hiding every other name.
export async function recordUnknownFields(logId: string | null, names: string[]): Promise<void> {
  if (!logId || names.length === 0) return;
  const unique = [...new Set(names.map((name) => name.replace(/\[\d+\]/g, "[]").replace(/^\[\]\.?/, "")))];
  try {
    await db.supplierCallLog.update({ where: { id: logId }, data: { unknownFields: unique.slice(0, 200) } });
  } catch {
    console.error("supplier log update failed");
  }
}

export async function expediaRequest(
  request: ExpediaRequest,
): Promise<{ status: number; data: unknown; logId: string | null; next: string | null }> {
  const { method, path, context } = request;
  const changesState = method !== "GET";
  const config = changesState ? readConfigOrNotSent() : readExpediaConfig();
  // On test.ean.com a booking WITHOUT the Test header is a real booking. A call that changes
  // something must carry it outside production, and always when the endpoint is the test one.
  if (changesState && !context.test && (!config.production || config.baseUrl === TEST_BASE_URL)) {
    throw new SupplierNotSent("Every non-GET Expedia call to the test endpoint must send the Test header");
  }

  const url = buildUrl(config.baseUrl, path, request.query, request.rawQuery);
  const logPath = maskQuery(url.slice(config.baseUrl.length));
  const attempts = changesState ? 1 : 2;

  for (let attempt = 1; ; attempt++) {
    const headers: Record<string, string> = {
      Authorization: authHeader(config.apiKey, config.sharedSecret, Date.now() / 1000),
      Accept: "application/json",
      "Accept-Encoding": "gzip",
      "User-Agent": context.userAgent || FALLBACK_USER_AGENT,
    };
    if (context.customerIp) headers["Customer-Ip"] = context.customerIp;
    if (context.sessionId) headers["Customer-Session-Id"] = context.sessionId;
    if (context.test) headers.Test = context.test;
    if (request.body !== undefined) headers["Content-Type"] = "application/json";

    const started = performance.now();
    const elapsed = () => Math.round(performance.now() - started);
    let status: number;
    let data: unknown;
    let link: string | null = null;
    let retryAfter: string | null = null;
    try {
      const response = await fetch(url, {
        method,
        headers,
        ...(request.body !== undefined ? { body: JSON.stringify(request.body) } : {}),
        signal: AbortSignal.timeout(request.timeoutMs),
      });
      status = response.status;
      link = response.headers.get("link");
      retryAfter = response.headers.get("retry-after");
      data = await readBody(response, request.maxResponseBytes ?? MAX_RESPONSE_BYTES); // the timeout covers the body too
    } catch (error) {
      const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
      const tooLarge = error instanceof SupplierResponseTooLarge;
      await writeLog({
        method,
        path: logPath,
        status: null,
        durationMs: elapsed(),
        affiliateReferenceId: request.affiliateReferenceId,
        searchRef: context.logRef,
        requestBody: request.body,
        error: timedOut ? "timeout" : tooLarge ? "too_large" : "network",
      });
      if (changesState) {
        throw new SupplierOutcomeUnknown(`Expedia ${method} ${path}: no clear answer (${timedOut ? "timeout" : tooLarge ? "answer too large" : "network"})`);
      }
      if (tooLarge) throw error; // asking again would only bring the same answer
      if (timedOut) throw new SupplierTimeout(`Expedia ${method} ${path} timed out`);
      if (attempt < attempts) continue;
      throw new SupplierUnavailable(`Expedia ${method} ${path} could not be reached`);
    }

    const logId = await writeLog({
      method,
      path: logPath,
      status,
      durationMs: elapsed(),
      affiliateReferenceId: request.affiliateReferenceId,
      searchRef: context.logRef,
      requestBody: request.body,
      responseBody: request.logResponseBody === false ? { omitted: true } : data,
    });

    // Paging exists only on GET lists; a Link header on a booking answer is ignored, so it can
    // never turn a successful booking into an error.
    if (status >= 200 && status < 300) return { status, data, logId, next: method === "GET" ? nextFromLink(link, config.baseUrl) : null };
    if (status === 401 || status === 403) throw new SupplierAuthError(`Expedia refused the credentials (HTTP ${status})`, status);
    if (status === 429) {
      const limited = new SupplierRateLimited("Expedia rate limit reached (HTTP 429)", status);
      limited.retryAfterMs = retryAfterMs(retryAfter);
      throw limited;
    }
    if (status >= 500) {
      if (changesState) throw new SupplierOutcomeUnknown(`Expedia ${method} ${path}: no clear answer (HTTP ${status})`, status);
      if (attempt < attempts) continue;
      throw new SupplierUnavailable(`Expedia ${method} ${path} failed (HTTP ${status})`, status);
    }
    throw new SupplierRequestRejected(`Expedia rejected ${method} ${path} (HTTP ${status})`, status);
  }
}
