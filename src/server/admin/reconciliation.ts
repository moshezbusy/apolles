import { serviceChargeKeptOfPaid } from "@/server/service-charge";
import { z } from "zod";
import { parseUsdToCents } from "@/lib/money";
import { audit } from "@/server/audit";
import { STATUS_LABEL, cell, decimal } from "@/server/booking/list";
import { db } from "@/server/db";

// The monthly reconciliation (spec section 7a; owner decision 2026-12-14). The admin uploads the
// supplier's invoice of a month as a small CSV (reference, amount, currency), and the report
// compares, booking by booking, what the agency paid (our CHARGE minus our REFUND in the wallet
// ledger) with what the supplier billed (every uploaded line for that booking), both up to the
// end of the month. A positive difference is an Apolles expense (spec section 0, point 6: a
// cancellation charge the supplier set higher than the one shown to the agent).
// Read only: nothing here moves money. Amounts are integer cents, USD (phase 1).
// The callers check requireAdmin().

export const SUPPLIERS = ["expedia", "hotelbeds", "tbo"] as const;
export type StatementSupplier = (typeof SUPPLIERS)[number];
export const SUPPLIER_NAMES: Record<StatementSupplier, string> = { expedia: "Expedia", hotelbeds: "Hotelbeds", tbo: "TBO" };

export const MAX_LINES = 5_000;
export const MAX_FILE_BYTES = 1_000_000;
const MAX_ERRORS = 20;
const MAX_ROWS = 5_000;

const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const supplierSchema = z.enum(SUPPLIERS);

export function isMonth(value: unknown): value is string {
  return monthSchema.safeParse(value).success;
}
export function isStatementSupplier(value: unknown): value is StatementSupplier {
  return supplierSchema.safeParse(value).success;
}

// "2026-11" → [2026-11-01T00:00Z, 2026-12-01T00:00Z).
function monthRange(month: string): { start: Date; end: Date } {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return { start: new Date(Date.UTC(y, m - 1, 1)), end: new Date(Date.UTC(y, m, 1)) };
}

// The month before `now`'s month (the one whose invoice has just come), "YYYY-MM".
export function previousMonth(now: Date = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
}

// ---------- the file ----------

export type StatementLine = { lineNo: number; reference: string; amountMinor: number; currency: string };
export type ParsedStatement = { ok: true; lines: StatementLine[] } | { ok: false; errors: string[] };

const COLUMNS = ["reference", "amount", "currency"] as const;
type Column = (typeof COLUMNS)[number];
const REFERENCE = /^[A-Za-z0-9_-]{1,64}$/;
const ZERO = /^-?0+(\.0{1,2})?$/;

// One CSV line into its values: commas separate, a value in double quotes may hold commas, and
// "" inside quotes is one quote. A line never spans two lines of the file.
function splitLine(line: string): string[] {
  const values: string[] = [];
  let value = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        value += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else value += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      values.push(value);
      value = "";
    } else value += ch;
  }
  values.push(value);
  return values.map((v) => v.trim());
}

function amountOf(text: string): number | null {
  if (ZERO.test(text)) return 0;
  return parseUsdToCents(text, { allowNegative: true });
}

// The admin's file, checked as a whole: any wrong line refuses the file (with line numbers, at
// most 20 messages), so a half-read invoice is never saved.
export function parseStatementCsv(text: string): ParsedStatement {
  const rows = text.replace(/^﻿/, "").split(/\r?\n/);
  if (rows.every((row) => row.trim() === "")) return { ok: false, errors: ["The file is empty."] };
  const headerIndex = rows.findIndex((row) => row.trim() !== "");
  const header = splitLine(rows[headerIndex]!).map((h) => h.toLowerCase());
  // Excel often adds empty columns at the end: they are left out (and their empty values).
  while (header.length > 1 && header.at(-1) === "") header.pop();
  const headerLine = headerIndex + 1;
  const errors: string[] = [];
  const at: Partial<Record<Column, number>> = {};
  header.forEach((name, i) => {
    if (!(COLUMNS as readonly string[]).includes(name)) errors.push(`Line ${headerLine}: unknown column "${name.slice(0, 40)}". The columns are reference, amount and (optional) currency.`);
    else if (at[name as Column] !== undefined) errors.push(`Line ${headerLine}: the column "${name}" is there twice.`);
    else at[name as Column] = i;
  });
  for (const needed of ["reference", "amount"] as const) {
    if (at[needed] === undefined && !errors.some((e) => e.includes(`"${needed}" is there twice`))) errors.push(`Line ${headerLine}: the column "${needed}" is missing.`);
  }
  if (errors.length > 0) return { ok: false, errors: capped(errors) };

  const data = rows.map((row, i) => ({ lineNo: i + 1, row })).slice(headerIndex + 1).filter(({ row }) => row.trim() !== "");
  if (data.length === 0) return { ok: false, errors: ["The file has no lines under the header."] };
  if (data.length > MAX_LINES) return { ok: false, errors: [`The file has more than ${MAX_LINES.toLocaleString("en-US")} lines.`] };

  const lines: StatementLine[] = [];
  for (const { lineNo, row } of data) {
    const values = splitLine(row);
    if (values.every((v) => v === "")) continue; // a row of commas only
    while (values.length > header.length && values.at(-1) === "") values.pop();
    if (values.length !== header.length) {
      errors.push(`Line ${lineNo}: expected ${header.length} values, found ${values.length}.`);
      continue;
    }
    // Our own references are upper case (APL-...); the supplier's numbers are kept as written.
    const written = values[at.reference!]!;
    const reference = /^apl-/i.test(written) ? written.toUpperCase() : written;
    const amountMinor = amountOf(values[at.amount!]!);
    const currency = (at.currency === undefined ? "" : values[at.currency]!).toUpperCase() || "USD";
    if (reference === "") errors.push(`Line ${lineNo}: the reference is empty.`);
    else if (!REFERENCE.test(reference)) errors.push(`Line ${lineNo}: the reference can have only letters, digits, - and _ (at most 64).`);
    else if (amountMinor === null) errors.push(`Line ${lineNo}: the amount must be a number in USD with at most 2 decimals, e.g. 412.80 or -35.00.`);
    else if (currency !== "USD") errors.push(`Line ${lineNo}: the currency must be USD.`);
    else lines.push({ lineNo, reference, amountMinor, currency });
  }
  return errors.length > 0 ? { ok: false, errors: capped(errors) } : { ok: true, lines };
}

function capped(errors: string[]): string[] {
  return errors.length > MAX_ERRORS ? [...errors.slice(0, MAX_ERRORS), `And ${errors.length - MAX_ERRORS} more problems.`] : errors;
}

// ---------- saving ----------

const saveInput = z
  .object({
    month: monthSchema,
    supplier: supplierSchema,
    fileName: z.string().max(500),
    lines: z
      .array(z.object({ lineNo: z.number().int().positive(), reference: z.string().regex(REFERENCE), amountMinor: z.number().int().safe(), currency: z.literal("USD") }).strict())
      .max(MAX_LINES),
  })
  .strict();

function supplierWhere(supplier: StatementSupplier) {
  // Rows from before the second supplier have "expedia" or, never in practice, null.
  return supplier === "expedia" ? { OR: [{ supplier: "expedia" }, { supplier: null }] } : { supplier };
}

// Saves the month's file for one supplier, in one transaction with its action-log row. A file
// already there for that month and supplier is replaced. Each line is matched to a booking of
// that supplier by our reference (APL-...) or the supplier's itinerary number.
export async function saveStatement(
  adminUserId: string,
  raw: { month: string; supplier: string; fileName: string; lines: StatementLine[] },
): Promise<{ lines: number; matched: number; totalMinor: number; replaced: boolean }> {
  // The file's name is only shown back: a very long one is cut, not a reason to refuse the file.
  const input = saveInput.parse({ ...raw, fileName: typeof raw.fileName === "string" ? raw.fileName.slice(0, 500) : raw.fileName });
  const fileName = input.fileName.replace(/[^\w .()-]/g, "_").slice(0, 120) || "statement.csv";
  const refs = [...new Set(input.lines.map((l) => l.reference))];
  const bookings = refs.length
    ? await db.booking.findMany({
        where: { AND: [supplierWhere(input.supplier), { OR: [{ reference: { in: refs } }, { supplierItineraryId: { in: refs } }] }] },
        select: { id: true, reference: true, supplierItineraryId: true },
      })
    : [];
  const byRef = new Map<string, string>();
  for (const b of bookings) {
    if (b.supplierItineraryId) byRef.set(b.supplierItineraryId, b.id);
  }
  for (const b of bookings) byRef.set(b.reference, b.id); // our own reference wins
  const matched = input.lines.filter((l) => byRef.has(l.reference)).length;
  const totalMinor = input.lines.reduce((sum, l) => sum + l.amountMinor, 0);

  return db.$transaction(async (tx) => {
    const old = await tx.supplierStatement.findUnique({ where: { month_supplier: { month: input.month, supplier: input.supplier } }, select: { id: true, fileName: true, _count: { select: { lines: true } } } });
    if (old) await tx.supplierStatement.delete({ where: { id: old.id } });
    const statement = await tx.supplierStatement.create({ data: { month: input.month, supplier: input.supplier, fileName, uploadedById: adminUserId } });
    if (input.lines.length) {
      await tx.supplierStatementLine.createMany({
        data: input.lines.map((l) => ({ statementId: statement.id, lineNo: l.lineNo, reference: l.reference, amountMinor: l.amountMinor, currency: l.currency, bookingId: byRef.get(l.reference) ?? null })),
      });
    }
    await audit(
      adminUserId,
      "reconciliation.statement_uploaded",
      "SupplierStatement",
      statement.id,
      old ? { fileName: old.fileName, lines: old._count.lines } : undefined,
      { month: input.month, supplier: input.supplier, fileName, lines: input.lines.length, matched, totalMinor },
      tx,
    );
    return { lines: input.lines.length, matched, totalMinor, replaced: !!old };
  });
}

// ---------- the report ----------

export type ReconciliationResult = "match" | "expense" | "billed_less" | "not_on_file";
export const RESULT_LABEL: Record<ReconciliationResult, string> = {
  match: "Matches",
  expense: "Apolles expense",
  billed_less: "Supplier billed less",
  not_on_file: "Not on supplier file",
};

// Per booking: the month's own money on each side (agencyPaidMinor, supplierBilledMinor), the
// difference to the end of the month (billed minus paid, everything so far: a charge billed a
// month later evens out then), and how much that difference moved in the month (changeMinor).
// The month's Apolles expense is the sum of the rises: an expense is counted once, in the month it
// arose, and never again when the booking has more activity later.
export type ReconciliationRow = {
  bookingId: string;
  reference: string;
  itinerary: string | null;
  agencyName: string;
  hotelName: string;
  status: string;
  agencyPaidMinor: number;
  // Apolles' service charge kept this month (plan 2026-12-25): Apolles' revenue, part of what the
  // agency paid, never billed by the supplier.
  serviceChargeMinor: number;
  supplierBilledMinor: number;
  differenceMinor: number;
  changeMinor: number;
  result: ReconciliationResult;
};

export type ReconciliationReport = {
  month: string;
  supplier: StatementSupplier;
  statement: { fileName: string; uploadedAt: Date; uploadedByEmail: string; lines: number } | null;
  rows: ReconciliationRow[];
  truncated: boolean;
  unmatched: { lineNo: number; reference: string; amountMinor: number }[];
  totals: { agencyPaidMinor: number; serviceChargeMinor: number; supplierBilledMinor: number; differenceMinor: number; changeMinor: number; expenseMinor: number; unmatchedMinor: number };
};

// Lines not matched when their file was uploaded, read again with each report (a booking can get
// its itinerary number after the upload, e.g. one confirmed late). At most this many.
const MAX_LOOSE_LINES = 20_000;

export async function reconciliationReport(month: string, supplier: string): Promise<ReconciliationReport> {
  const m = monthSchema.parse(month);
  const s = supplierSchema.parse(supplier);
  const { start, end } = monthRange(m);

  const statement = await db.supplierStatement.findUnique({
    where: { month_supplier: { month: m, supplier: s } },
    select: { fileName: true, uploadedAt: true, uploadedBy: { select: { email: true } }, lines: { orderBy: { lineNo: "asc" }, select: { id: true, lineNo: true, reference: true, amountMinor: true, bookingId: true } } },
  });
  const lines = statement?.lines ?? [];

  // Lines of this supplier's files up to this month that matched no booking (index bookingId),
  // matched again now by our reference or the itinerary number.
  const loose = await db.supplierStatementLine.findMany({
    where: { bookingId: null, statement: { supplier: s, month: { lte: m } } },
    select: { id: true, reference: true, amountMinor: true, statement: { select: { month: true } } },
    take: MAX_LOOSE_LINES,
  });
  const looseRefs = [...new Set(loose.map((l) => l.reference))];
  const found = looseRefs.length
    ? await db.booking.findMany({ where: { AND: [supplierWhere(s), { OR: [{ reference: { in: looseRefs } }, { supplierItineraryId: { in: looseRefs } }] }] }, select: { id: true, reference: true, supplierItineraryId: true } })
    : [];
  const bookingOfRef = new Map<string, string>();
  for (const b of found) if (b.supplierItineraryId) bookingOfRef.set(b.supplierItineraryId, b.id);
  for (const b of found) bookingOfRef.set(b.reference, b.id); // our own reference wins
  const lateMatch = new Map<string, { bookingId: string; amountMinor: number; month: string }>();
  for (const l of loose) {
    const bookingId = bookingOfRef.get(l.reference);
    if (bookingId) lateMatch.set(l.id, { bookingId, amountMinor: l.amountMinor, month: l.statement.month });
  }
  const bookingOfLine = (l: { id: string; bookingId: string | null }) => l.bookingId ?? lateMatch.get(l.id)?.bookingId ?? null;

  // The month's bookings: a charge or refund in our ledger that month (index type, createdAt),
  // or a line on the month's file.
  const ledgerRefs = await db.ledgerEntry.findMany({
    where: { type: { in: ["CHARGE", "REFUND"] }, createdAt: { gte: start, lt: end }, bookingRef: { not: null } },
    distinct: ["bookingRef"],
    orderBy: { bookingRef: "asc" },
    select: { bookingRef: true },
    take: MAX_ROWS + 1,
  });
  const lineBookingIds = [...new Set(lines.flatMap((l) => bookingOfLine(l) ?? []))];
  const bookings = await db.booking.findMany({
    where: { AND: [supplierWhere(s), { OR: [{ reference: { in: ledgerRefs.flatMap((r) => (r.bookingRef ? [r.bookingRef] : [])) } }, { id: { in: lineBookingIds } }] }] },
    orderBy: { reference: "asc" },
    take: MAX_ROWS + 1,
    select: { id: true, reference: true, supplierItineraryId: true, hotelName: true, status: true, totalMinor: true, serviceChargeMinor: true, agency: { select: { name: true } } },
  });
  const truncated = bookings.length > MAX_ROWS || ledgerRefs.length > MAX_ROWS;
  const listed = bookings.slice(0, MAX_ROWS);
  const refs = listed.map((b) => b.reference);
  const ids = listed.map((b) => b.id);

  // Both sides to the end of the month and to its start (indexes: LedgerEntry bookingRef,
  // SupplierStatementLine bookingId).
  const ledgerSum = (createdBefore: Date) =>
    refs.length ? db.ledgerEntry.groupBy({ by: ["bookingRef"], where: { bookingRef: { in: refs }, type: { in: ["CHARGE", "REFUND"] }, createdAt: { lt: createdBefore } }, _sum: { amountCents: true } }) : Promise.resolve([]);
  const billedSum = (months: { lte: string } | { lt: string }) =>
    ids.length ? db.supplierStatementLine.groupBy({ by: ["bookingId"], where: { bookingId: { in: ids }, statement: { supplier: s, month: months } }, _sum: { amountMinor: true }, _count: { _all: true } }) : Promise.resolve([]);
  const [paidToDate, paidBefore, billedToDate, billedBefore] = await Promise.all([ledgerSum(end), ledgerSum(start), billedSum({ lte: m }), billedSum({ lt: m })]);

  // A CHARGE is negative in the ledger (money out of the wallet), a REFUND positive: paid = -sum.
  const paid = (rows: { bookingRef: string | null; _sum: { amountCents: number | null } }[]) => new Map(rows.map((r) => [r.bookingRef!, -(r._sum.amountCents ?? 0)]));
  const billed = (rows: { bookingId: string | null; _sum: { amountMinor: number | null }; _count: { _all: number } }[], before: boolean) => {
    const map = new Map(rows.map((r) => [r.bookingId!, { sum: r._sum.amountMinor ?? 0, count: r._count._all }]));
    for (const late of lateMatch.values()) {
      if (before && late.month >= m) continue;
      const now = map.get(late.bookingId) ?? { sum: 0, count: 0 };
      map.set(late.bookingId, { sum: now.sum + late.amountMinor, count: now.count + 1 });
    }
    return map;
  };
  const [paidNow, paidThen, billedNow, billedThen] = [paid(paidToDate), paid(paidBefore), billed(billedToDate, false), billed(billedBefore, true)];

  const rows: ReconciliationRow[] = listed.map((b) => {
    const paidTotal = paidNow.get(b.reference) ?? 0;
    const paidEarlier = paidThen.get(b.reference) ?? 0;
    const bill = billedNow.get(b.id);
    const billedTotal = bill?.sum ?? 0;
    const billedEarlier = billedThen.get(b.id)?.sum ?? 0;
    // What the agency paid for the supplier's part: its payment less Apolles' kept charge.
    const keptTotal = serviceChargeKeptOfPaid(b.serviceChargeMinor, b.totalMinor, paidTotal);
    const keptEarlier = serviceChargeKeptOfPaid(b.serviceChargeMinor, b.totalMinor, paidEarlier);
    const differenceMinor = billedTotal - (paidTotal - keptTotal);
    const changeMinor = differenceMinor - (billedEarlier - (paidEarlier - keptEarlier));
    const result: ReconciliationResult = !bill && paidTotal !== 0 ? "not_on_file" : differenceMinor === 0 ? "match" : differenceMinor > 0 ? "expense" : "billed_less";
    return {
      bookingId: b.id,
      reference: b.reference,
      itinerary: b.supplierItineraryId,
      agencyName: b.agency.name,
      hotelName: b.hotelName,
      status: STATUS_LABEL[b.status] ?? b.status,
      agencyPaidMinor: paidTotal - paidEarlier,
      serviceChargeMinor: keptTotal - keptEarlier,
      supplierBilledMinor: billedTotal - billedEarlier,
      differenceMinor,
      changeMinor,
      result,
    };
  });
  const unmatched = lines.filter((l) => bookingOfLine(l) === null).map((l) => ({ lineNo: l.lineNo, reference: l.reference, amountMinor: l.amountMinor }));
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  return {
    month: m,
    supplier: s,
    statement: statement ? { fileName: statement.fileName, uploadedAt: statement.uploadedAt, uploadedByEmail: statement.uploadedBy.email, lines: lines.length } : null,
    rows,
    truncated,
    unmatched,
    totals: {
      agencyPaidMinor: sum(rows.map((r) => r.agencyPaidMinor)),
      serviceChargeMinor: sum(rows.map((r) => r.serviceChargeMinor)),
      supplierBilledMinor: sum(rows.map((r) => r.supplierBilledMinor)),
      differenceMinor: sum(rows.map((r) => r.differenceMinor)),
      changeMinor: sum(rows.map((r) => r.changeMinor)),
      expenseMinor: sum(rows.map((r) => Math.max(0, r.changeMinor))),
      unmatchedMinor: sum(unmatched.map((l) => l.amountMinor)),
    },
  };
}

// Every row of the report, the lines not found, and the totals. Text goes through cell() (quoted,
// and never read as a spreadsheet formula); amounts are plain numbers. Starts with a byte order
// mark so Excel reads names in any script. A cut report says so in its last line.
export async function reconciliationCsv(month: string, supplier: string): Promise<string> {
  const report = await reconciliationReport(month, supplier);
  const usd = (minor: number) => decimal(minor, "USD");
  const out = [["Booking", "Itinerary", "Agency", "Hotel", "Status", "Agency paid this month (net)", "Apolles service charge this month", "Supplier billed this month", "Difference to date", "Change this month", "Result"].map(cell).join(",")];
  for (const r of report.rows) {
    out.push([cell(r.reference), cell(r.itinerary ?? ""), cell(r.agencyName), cell(r.hotelName), cell(r.status), usd(r.agencyPaidMinor), usd(r.serviceChargeMinor), usd(r.supplierBilledMinor), usd(r.differenceMinor), usd(r.changeMinor), cell(RESULT_LABEL[r.result])].join(","));
  }
  for (const l of report.unmatched) {
    out.push([cell(l.reference), cell(""), cell(""), cell(""), cell(`Line ${l.lineNo}`), "", "", usd(l.amountMinor), "", "", cell("Not found in Apolles")].join(","));
  }
  const t = report.totals;
  out.push([cell("Total"), cell(""), cell(""), cell(""), cell(""), usd(t.agencyPaidMinor), usd(t.serviceChargeMinor), usd(t.supplierBilledMinor), usd(t.differenceMinor), usd(t.changeMinor), cell(`Apolles expense this month ${usd(t.expenseMinor)}`)].join(","));
  if (report.truncated) out.push(cell(`Cut at ${MAX_ROWS.toLocaleString("en-US")} bookings: the month has more.`));
  return `﻿${out.join("\n")}\n`;
}
