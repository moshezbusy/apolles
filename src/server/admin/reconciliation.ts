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

export const SUPPLIERS = ["expedia", "hotelbeds"] as const;
export type StatementSupplier = (typeof SUPPLIERS)[number];
export const SUPPLIER_NAMES: Record<StatementSupplier, string> = { expedia: "Expedia", hotelbeds: "Hotelbeds" };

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
  if (errors.length > 0) return { ok: false, errors };

  const data = rows.map((row, i) => ({ lineNo: i + 1, row })).slice(headerIndex + 1).filter(({ row }) => row.trim() !== "");
  if (data.length === 0) return { ok: false, errors: ["The file has no lines under the header."] };
  if (data.length > MAX_LINES) return { ok: false, errors: [`The file has more than ${MAX_LINES.toLocaleString("en-US")} lines.`] };

  const lines: StatementLine[] = [];
  for (const { lineNo, row } of data) {
    const values = splitLine(row);
    if (values.length !== header.length) {
      errors.push(`Line ${lineNo}: expected ${header.length} values, found ${values.length}.`);
      continue;
    }
    const reference = values[at.reference!]!;
    const amountMinor = amountOf(values[at.amount!]!);
    const currency = (at.currency === undefined ? "" : values[at.currency]!).toUpperCase() || "USD";
    if (reference === "") errors.push(`Line ${lineNo}: the reference is empty.`);
    else if (!REFERENCE.test(reference)) errors.push(`Line ${lineNo}: the reference can have only letters, digits, - and _ (at most 64).`);
    else if (amountMinor === null) errors.push(`Line ${lineNo}: the amount must be a number in USD with at most 2 decimals, e.g. 412.80 or -35.00.`);
    else if (currency !== "USD") errors.push(`Line ${lineNo}: the currency must be USD.`);
    else lines.push({ lineNo, reference, amountMinor, currency });
  }
  if (errors.length > MAX_ERRORS) return { ok: false, errors: [...errors.slice(0, MAX_ERRORS), `And ${errors.length - MAX_ERRORS} more problems.`] };
  return errors.length > 0 ? { ok: false, errors } : { ok: true, lines };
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
  const input = saveInput.parse(raw);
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

export type ReconciliationRow = {
  bookingId: string;
  reference: string;
  itinerary: string | null;
  agencyName: string;
  hotelName: string;
  status: string;
  agencyPaidMinor: number;
  supplierBilledMinor: number;
  differenceMinor: number;
  result: ReconciliationResult;
};

export type ReconciliationReport = {
  month: string;
  supplier: StatementSupplier;
  statement: { fileName: string; uploadedAt: Date; uploadedByEmail: string; lines: number } | null;
  rows: ReconciliationRow[];
  truncated: boolean;
  unmatched: { lineNo: number; reference: string; amountMinor: number }[];
  totals: { agencyPaidMinor: number; supplierBilledMinor: number; differenceMinor: number; expenseMinor: number; unmatchedMinor: number };
};

export async function reconciliationReport(month: string, supplier: string): Promise<ReconciliationReport> {
  const m = monthSchema.parse(month);
  const s = supplierSchema.parse(supplier);
  const { start, end } = monthRange(m);

  const statement = await db.supplierStatement.findUnique({
    where: { month_supplier: { month: m, supplier: s } },
    select: { fileName: true, uploadedAt: true, uploadedBy: { select: { email: true } }, lines: { orderBy: { lineNo: "asc" }, select: { lineNo: true, reference: true, amountMinor: true, bookingId: true } } },
  });
  const lines = statement?.lines ?? [];

  // The month's bookings: a charge or refund in our ledger that month (index type, createdAt),
  // or a line on the month's file.
  const ledgerRefs = await db.ledgerEntry.findMany({
    where: { type: { in: ["CHARGE", "REFUND"] }, createdAt: { gte: start, lt: end }, bookingRef: { not: null } },
    distinct: ["bookingRef"],
    select: { bookingRef: true },
    take: MAX_ROWS + 1,
  });
  const lineBookingIds = [...new Set(lines.flatMap((l) => (l.bookingId ? [l.bookingId] : [])))];
  const bookings = await db.booking.findMany({
    where: { AND: [supplierWhere(s), { OR: [{ reference: { in: ledgerRefs.flatMap((r) => (r.bookingRef ? [r.bookingRef] : [])) } }, { id: { in: lineBookingIds } }] }] },
    orderBy: { reference: "asc" },
    take: MAX_ROWS + 1,
    select: { id: true, reference: true, supplierItineraryId: true, hotelName: true, status: true, agency: { select: { name: true } } },
  });
  const truncated = bookings.length > MAX_ROWS || ledgerRefs.length > MAX_ROWS;
  const listed = bookings.slice(0, MAX_ROWS);

  // Both sides to the end of the month (indexes: LedgerEntry bookingRef, SupplierStatementLine bookingId).
  const paid = listed.length
    ? await db.ledgerEntry.groupBy({ by: ["bookingRef", "type"], where: { bookingRef: { in: listed.map((b) => b.reference) }, type: { in: ["CHARGE", "REFUND"] }, createdAt: { lt: end } }, _sum: { amountCents: true } })
    : [];
  const billed = listed.length
    ? await db.supplierStatementLine.groupBy({ by: ["bookingId"], where: { bookingId: { in: listed.map((b) => b.id) }, statement: { supplier: s, month: { lte: m } } }, _sum: { amountMinor: true }, _count: { _all: true } })
    : [];
  const paidByRef = new Map<string, number>();
  for (const p of paid) {
    // A CHARGE is negative in the ledger (money out of the wallet), a REFUND positive.
    paidByRef.set(p.bookingRef!, (paidByRef.get(p.bookingRef!) ?? 0) - (p._sum.amountCents ?? 0));
  }
  const billedById = new Map(billed.map((b) => [b.bookingId!, { sum: b._sum.amountMinor ?? 0, count: b._count._all }]));

  const rows: ReconciliationRow[] = listed.map((b) => {
    const agencyPaidMinor = paidByRef.get(b.reference) ?? 0;
    const bill = billedById.get(b.id);
    const supplierBilledMinor = bill?.sum ?? 0;
    const differenceMinor = supplierBilledMinor - agencyPaidMinor;
    const result: ReconciliationResult = !bill && agencyPaidMinor !== 0 ? "not_on_file" : differenceMinor === 0 ? "match" : differenceMinor > 0 ? "expense" : "billed_less";
    return { bookingId: b.id, reference: b.reference, itinerary: b.supplierItineraryId, agencyName: b.agency.name, hotelName: b.hotelName, status: STATUS_LABEL[b.status] ?? b.status, agencyPaidMinor, supplierBilledMinor, differenceMinor, result };
  });
  const unmatched = lines.filter((l) => !l.bookingId).map((l) => ({ lineNo: l.lineNo, reference: l.reference, amountMinor: l.amountMinor }));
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
      supplierBilledMinor: sum(rows.map((r) => r.supplierBilledMinor)),
      differenceMinor: sum(rows.map((r) => r.differenceMinor)),
      expenseMinor: sum(rows.map((r) => Math.max(0, r.differenceMinor))),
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
  const out = [["Booking", "Itinerary", "Agency", "Hotel", "Status", "Agency paid (net)", "Supplier billed", "Difference", "Result"].map(cell).join(",")];
  for (const r of report.rows) {
    out.push([cell(r.reference), cell(r.itinerary ?? ""), cell(r.agencyName), cell(r.hotelName), cell(r.status), usd(r.agencyPaidMinor), usd(r.supplierBilledMinor), usd(r.differenceMinor), cell(RESULT_LABEL[r.result])].join(","));
  }
  for (const l of report.unmatched) {
    out.push([cell(l.reference), cell(""), cell(""), cell(""), cell(`Line ${l.lineNo}`), "", usd(l.amountMinor), "", cell("Not found in Apolles")].join(","));
  }
  const t = report.totals;
  out.push([cell("Total"), cell(""), cell(""), cell(""), cell(""), usd(t.agencyPaidMinor), usd(t.supplierBilledMinor), usd(t.differenceMinor), cell(`Apolles expense ${usd(t.expenseMinor)}`)].join(","));
  if (report.truncated) out.push(cell(`Cut at ${MAX_ROWS.toLocaleString("en-US")} bookings: the month has more.`));
  return `﻿${out.join("\n")}\n`;
}
