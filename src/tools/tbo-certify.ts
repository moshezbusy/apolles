/**
 * Runs TBO's certification cases on TBO's STAGING system, through the running service itself
 * (its own HTTP API), and writes the request/response JSON files TBO asks for.
 *
 *   node dist/tools/tbo-certify.js --out /data/tbo-certification            search + PreBook only
 *   node dist/tools/tbo-certify.js --out /data/tbo-certification --book     the full flow (dummy bookings)
 *   ... --only 1,7                                                          some cases only
 *
 * The BookingDetail call is the service's own check 120 s after each booking. Nothing is cancelled.
 * The JSON comes from the audit log, which never holds the credentials.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AuditEntry } from '../audit/audit.js';
import { moneyToDecimal } from '../core/money.js';
import type { BookingAnswer, Guest, Occupancy, Quote, RateOffer, SearchResult } from '../core/types.js';

/** The only host this tool may book on. */
export const STAGING_HOST = 'api.tbotechnology.in';
/** Hotels TBO named for testing supplements (their review sheet, September 2026). */
export const TEST_HOTELS = ['1376565', '1345318', '1345320', '1200255', '1128760', '1250333', '1078234', '1347149', '1358855', '1345321', '1108025', '1356271', '1267547'];

export interface CertCase { n: number; title: string; rooms: Occupancy[]; nationality: string; daysAhead: number; nights: number; supplements?: boolean }
const a = (adults: number, ...childrenAges: number[]): Occupancy => ({ adults, childrenAges });
export const CASES: CertCase[] = [
  { n: 1, title: 'Room 1: 1 adult', rooms: [a(1)], nationality: 'IL', daysAhead: 45, nights: 2 },
  { n: 2, title: 'Room 1: 1 adult, 1 child', rooms: [a(1, 6)], nationality: 'US', daysAhead: 52, nights: 3 },
  { n: 3, title: 'Room 1: 2 adults, 2 children', rooms: [a(2, 4, 9)], nationality: 'GB', daysAhead: 61, nights: 4 },
  { n: 4, title: 'Room 1: 1 adult | Room 2: 1 adult', rooms: [a(1), a(1)], nationality: 'IL', daysAhead: 68, nights: 2 },
  { n: 5, title: 'Room 1: 1 adult, 1 child | Room 2: 1 adult', rooms: [a(1, 8), a(1)], nationality: 'DE', daysAhead: 75, nights: 3 },
  { n: 6, title: 'Room 1: 1 adult, 2 children | Room 2: 2 adults', rooms: [a(1, 5, 11), a(2)], nationality: 'FR', daysAhead: 83, nights: 2 },
  { n: 7, title: 'Booking with supplements', rooms: [a(2)], nationality: 'IL', daysAhead: 90, nights: 5, supplements: true },
];

const FIRST = ['Adam', 'Maya', 'Daniel', 'Emma', 'Noah', 'Lily'];
export function guestsFor(rooms: Occupancy[]): Guest[][] {
  let i = 0;
  const next = () => { const n = i++; return { firstName: FIRST[n % FIRST.length]!, lastName: 'Testguest', title: (n % 2 ? 'Ms' : 'Mr') as 'Ms' | 'Mr' }; };
  return rooms.map((r) => [
    ...Array.from({ length: r.adults }, (): Guest => ({ ...next(), type: 'ADULT' })),
    ...r.childrenAges.map((age): Guest => ({ ...next(), type: 'CHILD', age })),
  ]);
}

/** The cheapest rate that fits the case; refundable rates first. */
export function pickOffers(offers: RateOffer[], needSupplements: boolean): RateOffer[] {
  return offers
    .filter((o) => o.supplierId === 'tbo' && o.environment === 'test' && (!needSupplements || (o.payAtHotel?.length ?? 0) > 0))
    .sort((x, y) => Number(y.cancellation.refundable) - Number(x.cancellation.refundable) || x.total.minor - y.total.minor);
}

/** The RQ/RS files of one case, from the audit entries of its calls. */
export function caseFiles(entries: AuditEntry[]): { name: string; text: string }[] {
  const out: { name: string; text: string }[] = [];
  const steps = [['search', 'Search'], ['checkRate', 'PreBook'], ['book', 'Book'], ['getBooking', 'BookingDetail']] as const;
  let n = 0;
  for (const [operation, name] of steps) {
    const e = entries.filter((x) => x.operation === operation && x.responseBody).at(-1);
    if (!e) continue;
    if (new URL(e.url).hostname !== STAGING_HOST) throw new Error(`${name}: the call did not go to TBO staging`);
    if (e.truncated?.length) throw new Error(`${name}: the logged answer was cut; raise AUDIT_MAX_BODY_KB and run again`);
    for (const [kind, body] of [['RQ', e.requestBody], ['RS', e.responseBody]] as const) {
      out.push({ name: `${String(++n).padStart(2, '0')}-${name}-${kind}.json`, text: `${JSON.stringify(JSON.parse(body ?? 'null'), null, 2)}\n` });
    }
  }
  return out;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const opt = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
  const out = opt('out');
  if (!out) throw new Error('--out <directory> is required');
  const only = opt('only')?.split(',').map(Number);
  const book = args.includes('--book');
  const base = `http://127.0.0.1:${process.env['PORT'] ?? '8080'}`;
  const auditDir = process.env['AUDIT_DIR'] ?? 'audit-logs';

  const api = async <T>(method: string, path: string, body?: unknown): Promise<{ data: T; requestId: string }> => {
    const res = await fetch(base + path, {
      method, headers: { 'x-api-key': process.env['APOLLES_API_KEY'] ?? '', ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(180_000),
    });
    const data = (await res.json()) as T & { error?: string; message?: string };
    if (!res.ok) throw new Error(`${method} ${path}: ${data.error ?? res.status} ${data.message ?? ''}`);
    return { data, requestId: res.headers.get('x-request-id') ?? '' };
  };
  const audit = async (match: (e: AuditEntry) => boolean): Promise<AuditEntry[]> => {
    const files = (await readdir(auditDir)).filter((f) => f.endsWith('.jsonl')).sort().slice(-2);
    const lines = (await Promise.all(files.map((f) => readFile(join(auditDir, f), 'utf8')))).join('').split('\n').filter(Boolean);
    return lines.map((l) => JSON.parse(l) as AuditEntry).filter((e) => e.supplierId === 'tbo' && match(e));
  };
  const day = (ahead: number) => new Date(Date.now() + ahead * 86_400_000).toISOString().slice(0, 10);

  const done: { c: CertCase; ids: Set<string>; reference?: string; line: string }[] = [];
  for (const c of CASES.filter((x) => !only || only.includes(x.n))) {
    const ids = new Set<string>();
    const entry: (typeof done)[number] = { c, ids, line: '' };
    done.push(entry);
    try {
      const search = await api<SearchResult>('POST', '/v1/search', {
        checkIn: day(c.daysAhead), checkOut: day(c.daysAhead + c.nights), rooms: c.rooms, hotelIds: TEST_HOTELS.map((h) => `tbo-${h}`), currency: 'USD', nationality: c.nationality, suppliers: ['tbo'],
      });
      ids.add(search.requestId);
      const offers = pickOffers(search.data.offers, c.supplements ?? false);
      if (!offers.length) throw new Error(`no fitting rate (${search.data.offers.length} offers; ${JSON.stringify(search.data.suppliers[0]?.error ?? search.data.suppliers[0]?.skipped ?? '')})`);
      let quote: Quote | undefined;
      for (const offer of offers.slice(0, 5)) {
        try {
          const q = await api<Quote>('POST', '/v1/quotes', { offerId: offer.offerId });
          ids.add(q.requestId);
          quote = q.data;
          break;
        } catch (err) { console.log(`  case ${c.n}: ${err instanceof Error ? err.message : String(err)}; next rate`); }
      }
      if (!quote) throw new Error('no rate passed PreBook');
      const o = quote.offer;
      entry.line = `${o.supplierHotelCode} | ${o.rooms.map((r) => r.roomName).join(' + ')} | ${moneyToDecimal(o.total)} ${o.total.currency} | price changed ${quote.priceChanged}, terms changed ${quote.cancellationChanged}`;
      if (book) {
        if (o.environment !== 'test') throw new Error('not a test rate: refused');
        entry.reference = `APL-C${c.n}-${randomBytes(4).toString('hex').toUpperCase()}`;
        const guests = guestsFor(c.rooms);
        const b = await api<BookingAnswer>('POST', '/v1/bookings', {
          clientReference: entry.reference, quoteId: quote.quoteId, approvedTotal: o.total, guests, payment: { type: 'AGENCY_CREDIT' },
          holder: { firstName: guests[0]![0]!.firstName, lastName: guests[0]![0]!.lastName },
        });
        ids.add(b.requestId);
        entry.line += ` | ${entry.reference} ${b.data.status} ${b.data.supplierBookingRef ?? b.data.failureReason ?? ''}`;
      }
      console.log(`case ${c.n}: ${entry.line}`);
    } catch (err) {
      entry.line += ` FAILED: ${err instanceof Error ? err.message : String(err)}`;
      console.log(`case ${c.n}:${entry.line}`);
    }
  }

  const waiting = done.filter((d) => d.reference);
  if (waiting.length) {
    console.log('waiting for BookingDetail (120 s after each booking)...');
    for (let i = 0; i < 16; i++) {
      await new Promise((r) => setTimeout(r, 15_000));
      const seen = await audit((e) => e.operation === 'getBooking' && !!e.responseBody);
      if (waiting.every((d) => seen.some((e) => e.requestBody?.includes(d.reference!)))) break;
    }
  }
  for (const d of done) {
    const entries = await audit((e) => d.ids.has(e.requestId) || (!!d.reference && !!e.requestBody?.includes(d.reference)));
    const dir = join(out, `Case-${String(d.c.n).padStart(2, '0')}`);
    await mkdir(dir, { recursive: true });
    const files = caseFiles(entries);
    for (const f of files) await writeFile(join(dir, f.name), f.text);
    console.log(`case ${d.c.n}: ${files.length} files`);
  }
}

if (process.argv[1]?.endsWith('tbo-certify.js')) {
  main().catch((err) => {
    console.error(`FAILED: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  });
}
