import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { resetTestDb } from "@/test/db";
import { parseStatementCsv, reconciliationCsv, reconciliationReport, saveStatement } from "./reconciliation";

// The monthly reconciliation (spec 7a; owner decision 2026-12-14: the admin uploads the
// supplier's invoice as a CSV). Amounts are cents. Per booking: what the agency paid and what the
// supplier billed in the month; "Difference" is supplier billed minus agency paid, to the end of
// the month on both sides; "Change" is how much the difference moved in the month. The month's
// Apolles expense is the rise in differences, so one expense is counted once, in one month.

describe("parseStatementCsv", () => {
  it("reads references and amounts in cents, never through a float", () => {
    const result = parseStatementCsv('﻿reference,amount,currency\r\nAPL-AAAAAAA1,412.80,USD\r\n"8123456789",-35,usd\r\n\r\nAPL-AAAAAAA2,"1,234.50",\nAPL-AAAAAAA3,0.00,USD\n');
    expect(result).toEqual({
      ok: true,
      lines: [
        { lineNo: 2, reference: "APL-AAAAAAA1", amountMinor: 41280, currency: "USD" },
        { lineNo: 3, reference: "8123456789", amountMinor: -3500, currency: "USD" },
        { lineNo: 5, reference: "APL-AAAAAAA2", amountMinor: 123450, currency: "USD" },
        { lineNo: 6, reference: "APL-AAAAAAA3", amountMinor: 0, currency: "USD" },
      ],
    });
  });

  it("takes the columns in any order; currency is optional", () => {
    expect(parseStatementCsv("Amount , Reference\n10.1,APL-AAAAAAA1\n")).toEqual({ ok: true, lines: [{ lineNo: 2, reference: "APL-AAAAAAA1", amountMinor: 1010, currency: "USD" }] });
  });

  it("refuses the whole file, with line numbers, when anything is wrong", () => {
    const bad = parseStatementCsv("reference,amount,currency\nAPL-1,12.345,USD\n,5,USD\nAPL-2,5,EUR\nAPL-3,abc,USD\nAPL 4;DROP,1,USD\nAPL-5,1\n");
    expect(bad.ok).toBe(false);
    if (bad.ok) return;
    expect(bad.errors).toEqual([
      "Line 2: the amount must be a number in USD with at most 2 decimals, e.g. 412.80 or -35.00.",
      "Line 3: the reference is empty.",
      "Line 4: the currency must be USD.",
      "Line 5: the amount must be a number in USD with at most 2 decimals, e.g. 412.80 or -35.00.",
      "Line 6: the reference can have only letters, digits, - and _ (at most 64).",
      "Line 7: expected 3 values, found 2.",
    ]);
  });

  it("refuses a file without the needed columns, or with an unknown one", () => {
    expect(parseStatementCsv("ref,amount\nAPL-1,1\n")).toEqual({ ok: false, errors: ['Line 1: unknown column "ref". The columns are reference, amount and (optional) currency.', 'Line 1: the column "reference" is missing.'] });
    expect(parseStatementCsv("reference,amount,amount\nAPL-1,1,1\n")).toEqual({ ok: false, errors: ['Line 1: the column "amount" is there twice.'] });
    expect(parseStatementCsv("")).toEqual({ ok: false, errors: ["The file is empty."] });
    expect(parseStatementCsv("reference,amount\n")).toEqual({ ok: false, errors: ["The file has no lines under the header."] });
  });

  it("refuses more than 5,000 lines, and says at most 20 problems", () => {
    const many = `reference,amount\n${"APL-1,1\n".repeat(5001)}`;
    expect(parseStatementCsv(many)).toEqual({ ok: false, errors: ["The file has more than 5,000 lines."] });
    const wrong = parseStatementCsv(`reference,amount\n${"APL-1,x\n".repeat(30)}`);
    expect(wrong.ok ? [] : wrong.errors).toHaveLength(21);
    expect(wrong.ok ? "" : wrong.errors[20]).toBe("And 10 more problems.");
  });

  it("takes what Excel writes: empty columns at the end, rows of commas only; our references in any case", () => {
    expect(parseStatementCsv("reference,amount,,\napl-aaaaaaa1,1.00,,\n,,,\nIT-x9,2.00\n")).toEqual({
      ok: true,
      lines: [
        { lineNo: 2, reference: "APL-AAAAAAA1", amountMinor: 100, currency: "USD" },
        { lineNo: 4, reference: "IT-x9", amountMinor: 200, currency: "USD" },
      ],
    });
    expect(parseStatementCsv("reference,amount,,\nAPL-1,1.00,x,\n").ok).toBe(false);
  });

  it("says at most 20 problems about the header too", () => {
    const wrong = parseStatementCsv(`reference,amount,${"x,".repeat(200)}y\nAPL-1,1\n`);
    expect(wrong.ok ? [] : wrong.errors).toHaveLength(21);
  });

  it("reads quoted values with commas and doubled quotes", () => {
    expect(parseStatementCsv('reference,amount\n"APL-1","2,000.00"\n')).toEqual({ ok: true, lines: [{ lineNo: 2, reference: "APL-1", amountMinor: 200000, currency: "USD" }] });
    expect(parseStatementCsv('reference,amount\n"APL-""1",1\n').ok).toBe(false);
  });
});

const NOV = "2026-11";
const at = (iso: string) => new Date(iso);

async function seed() {
  await db.agency.create({ data: { id: "A", name: "Agency A", country: "IL", bankReference: "APL-A" } });
  await db.user.create({ data: { id: "agent", email: "a@t.local", name: "A", role: "AGENT", agencyId: "A" } });
  await db.user.create({ data: { id: "admin", email: "admin@t.local", name: "Admin", role: "ADMIN" } });
  const booking = (reference: string, supplier: string, itinerary: string, status: "CONFIRMED" | "CANCELLED" = "CONFIRMED") =>
    db.booking.create({
      data: {
        reference, agencyId: "A", userId: "agent", status, supplier, supplierItineraryId: itinerary, propertyId: "1", hotelName: `Hotel ${reference}`, hotelCity: "Paris", roomId: "r", roomName: "Room", rateId: "x",
        bedGroupId: "b", bedDescription: "1 King Bed", checkin: "2026-12-10", checkout: "2026-12-12", adults: 2, childAges: [], leadGivenName: "Dana", leadFamilyName: "Levi",
        leadEmail: "d@e.co", leadPhone: "+972 501234567", guests: [], refundable: true, totalMinor: 10_000, currency: "USD", price: {}, cancelPenalties: [], nonrefundableDateRanges: [], priceCheckToken: "t",
      },
    });
  await booking("APL-MATCH001", "expedia", "IT-1");
  await booking("APL-EXPENSE1", "expedia", "IT-2", "CANCELLED");
  await booking("APL-MISSING1", "expedia", "IT-3");
  await booking("APL-LATE0001", "expedia", "IT-4");
  await booking("APL-HBEDS001", "hotelbeds", "HB-1");
  let n = 0;
  const entry = (type: "CHARGE" | "REFUND" | "TOPUP_BANK", amountCents: number, bookingRef: string | null, createdAt: string) =>
    db.ledgerEntry.create({ data: { agencyId: "A", type, amountCents, bookingRef, reason: type, idempotencyKey: `k${n++}`, createdAt: at(createdAt) } });
  await entry("TOPUP_BANK", 1_000_000, null, "2026-11-01T08:00:00Z");
  await entry("CHARGE", -10_000, "APL-MATCH001", "2026-11-03T10:00:00Z");
  // Cancelled: charged 100, the agent was shown a 20 charge, so 80 came back; the supplier kept 30
  // (spec section 0, point 6: the 10 is an Apolles expense).
  await entry("CHARGE", -10_000, "APL-EXPENSE1", "2026-11-04T10:00:00Z");
  await entry("REFUND", 8_000, "APL-EXPENSE1", "2026-11-20T10:00:00Z");
  await entry("CHARGE", -10_000, "APL-MISSING1", "2026-11-05T10:00:00Z");
  await entry("CHARGE", -10_000, "APL-LATE0001", "2026-11-30T23:59:00Z");
  await entry("CHARGE", -10_000, "APL-HBEDS001", "2026-11-06T10:00:00Z");
  // December activity never counts in November.
  await entry("CHARGE", -5_000, "APL-MATCH001", "2026-12-01T00:00:00Z");
}

describe("saving a statement and the report", () => {
  beforeEach(async () => {
    await resetTestDb();
    await seed();
  });

  async function uploadNovember() {
    const parsed = parseStatementCsv("reference,amount\nAPL-MATCH001,100.00\nIT-2,30.00\n=cmd|' /C calc'!A0,5.00\nAPL-HBEDS001,100.00\n");
    // The third line's reference is refused by the parser: this file is fixed below.
    expect(parsed.ok).toBe(false);
    const good = parseStatementCsv("reference,amount\nAPL-MATCH001,100.00\nIT-2,30.00\nUNKNOWN-9,5.00\nAPL-HBEDS001,100.00\n");
    if (!good.ok) throw new Error("bad test file");
    return saveStatement("admin", { month: NOV, supplier: "expedia", fileName: "nov.csv", lines: good.lines });
  }

  it("matches lines to bookings of that supplier, by our reference or the itinerary number, and logs the upload", async () => {
    expect(await uploadNovember()).toEqual({ lines: 4, matched: 2, totalMinor: 23_500, replaced: false });
    const lines = await db.supplierStatementLine.findMany({ orderBy: { lineNo: "asc" }, include: { statement: true } });
    const ids = Object.fromEntries((await db.booking.findMany({ select: { id: true, reference: true } })).map((b) => [b.reference, b.id]));
    expect(lines.map((l) => [l.reference, l.bookingId])).toEqual([
      ["APL-MATCH001", ids["APL-MATCH001"]],
      ["IT-2", ids["APL-EXPENSE1"]],
      ["UNKNOWN-9", null],
      ["APL-HBEDS001", null], // a Hotelbeds booking is not on Expedia's invoice
    ]);
    const log = await db.auditLog.findFirstOrThrow({ where: { action: "reconciliation.statement_uploaded" } });
    expect(log).toMatchObject({ actorUserId: "admin", targetType: "SupplierStatement", after: { month: NOV, supplier: "expedia", fileName: "nov.csv", lines: 4, matched: 2, totalMinor: 23_500 } });
  });

  it("a second upload for the same month and supplier replaces the first", async () => {
    await uploadNovember();
    const again = parseStatementCsv("reference,amount\nAPL-MATCH001,100.00\n");
    if (!again.ok) throw new Error("bad test file");
    expect(await saveStatement("admin", { month: NOV, supplier: "expedia", fileName: "nov-v2.csv", lines: again.lines })).toMatchObject({ lines: 1, replaced: true });
    expect(await db.supplierStatement.count()).toBe(1);
    expect(await db.supplierStatementLine.count()).toBe(1);
  });

  it("refuses a bad month or supplier", async () => {
    await expect(saveStatement("admin", { month: "2026-13", supplier: "expedia", fileName: "x.csv", lines: [] })).rejects.toThrow();
    await expect(saveStatement("admin", { month: NOV, supplier: "agoda", fileName: "x.csv", lines: [] })).rejects.toThrow();
  });

  it("compares each booking: matches, an Apolles expense, not on the file, and lines not found", async () => {
    await uploadNovember();
    const report = await reconciliationReport(NOV, "expedia");
    expect(report.statement).toMatchObject({ fileName: "nov.csv", uploadedByEmail: "admin@t.local" });
    expect(report.rows.map((r) => [r.reference, r.agencyPaidMinor, r.supplierBilledMinor, r.differenceMinor, r.changeMinor, r.result])).toEqual([
      ["APL-EXPENSE1", 2_000, 3_000, 1_000, 1_000, "expense"],
      ["APL-LATE0001", 10_000, 0, -10_000, -10_000, "not_on_file"],
      ["APL-MATCH001", 10_000, 10_000, 0, 0, "match"],
      ["APL-MISSING1", 10_000, 0, -10_000, -10_000, "not_on_file"],
    ]);
    expect(report.unmatched.map((l) => [l.lineNo, l.reference, l.amountMinor])).toEqual([
      [4, "UNKNOWN-9", 500],
      [5, "APL-HBEDS001", 10_000],
    ]);
    expect(report.totals).toEqual({ agencyPaidMinor: 32_000, serviceChargeMinor: 0, supplierBilledMinor: 13_000, differenceMinor: -19_000, changeMinor: -19_000, expenseMinor: 1_000, unmatchedMinor: 10_500 });
  });

  it("a charge the supplier bills a month later is a difference in the first month and matches in the next", async () => {
    await uploadNovember();
    const dec = parseStatementCsv("reference,amount\nAPL-LATE0001,100.00\nAPL-MATCH001,50.00\n");
    if (!dec.ok) throw new Error("bad test file");
    await saveStatement("admin", { month: "2026-12", supplier: "expedia", fileName: "dec.csv", lines: dec.lines });
    const report = await reconciliationReport("2026-12", "expedia");
    // December's own money: APL-LATE0001 was paid in November and billed now.
    expect(report.rows.map((r) => [r.reference, r.agencyPaidMinor, r.supplierBilledMinor, r.differenceMinor, r.changeMinor, r.result])).toEqual([
      ["APL-LATE0001", 0, 10_000, 0, 10_000, "match"],
      ["APL-MATCH001", 5_000, 5_000, 0, 0, "match"],
    ]);
    // November is unchanged by December's file.
    expect((await reconciliationReport(NOV, "expedia")).rows.find((r) => r.reference === "APL-LATE0001")?.result).toBe("not_on_file");
  });

  it("an expense is counted once: in the month it arose, not again when the booking moves later", async () => {
    const nov = parseStatementCsv("reference,amount\nAPL-MATCH001,110.00\n");
    if (!nov.ok) throw new Error("bad test file");
    await saveStatement("admin", { month: NOV, supplier: "expedia", fileName: "nov.csv", lines: nov.lines });
    expect((await reconciliationReport(NOV, "expedia")).totals.expenseMinor).toBe(1_000);
    // December: charged 50 more, then 80 back; the supplier bills 50 and credits 80 (two lines).
    await db.ledgerEntry.create({ data: { agencyId: "A", type: "REFUND", amountCents: 8_000, bookingRef: "APL-MATCH001", reason: "REFUND", idempotencyKey: "dec-refund", createdAt: at("2026-12-15T10:00:00Z") } });
    const dec = parseStatementCsv("reference,amount\nAPL-MATCH001,50.00\nAPL-MATCH001,-80.00\n");
    if (!dec.ok) throw new Error("bad test file");
    await saveStatement("admin", { month: "2026-12", supplier: "expedia", fileName: "dec.csv", lines: dec.lines });
    const report = await reconciliationReport("2026-12", "expedia");
    expect(report.rows.map((r) => [r.reference, r.agencyPaidMinor, r.supplierBilledMinor, r.differenceMinor, r.changeMinor, r.result])).toEqual([
      ["APL-MATCH001", -3_000, -3_000, 1_000, 0, "expense"],
    ]);
    // The month's billed total is the month's file total; no new expense.
    expect(report.totals).toMatchObject({ supplierBilledMinor: -3_000, expenseMinor: 0, changeMinor: 0, differenceMinor: 1_000 });
  });

  it("a line whose booking gets its itinerary number after the upload is matched when the report is read", async () => {
    const nov = parseStatementCsv("reference,amount\nIT-LATE,100.00\n");
    if (!nov.ok) throw new Error("bad test file");
    await saveStatement("admin", { month: NOV, supplier: "expedia", fileName: "nov.csv", lines: nov.lines });
    await db.booking.update({ where: { reference: "APL-MISSING1" }, data: { supplierItineraryId: "IT-LATE" } });
    const report = await reconciliationReport(NOV, "expedia");
    expect(report.rows.find((r) => r.reference === "APL-MISSING1")).toMatchObject({ supplierBilledMinor: 10_000, differenceMinor: 0, result: "match" });
    expect(report.unmatched).toEqual([]);
  });

  it("a long file name is cut, not refused", async () => {
    await expect(saveStatement("admin", { month: NOV, supplier: "expedia", fileName: `${"n".repeat(900)}.csv`, lines: [] })).resolves.toMatchObject({ lines: 0 });
    expect((await db.supplierStatement.findFirstOrThrow()).fileName.length).toBeLessThanOrEqual(120);
  });

  it("each supplier is its own report; a month without a file says so", async () => {
    const hb = await reconciliationReport(NOV, "hotelbeds");
    expect(hb.statement).toBeNull();
    expect(hb.rows.map((r) => [r.reference, r.result])).toEqual([["APL-HBEDS001", "not_on_file"]]);
  });

  it("Apolles' service charge is its revenue: not counted as money the supplier should bill (plan 2026-12-25)", async () => {
    // APL-MATCH001: supplier 100 + charge 10 paid in full; APL-EXPENSE1: charge 10, cancelled with
    // the supplier keeping 30 of 100, so the agency paid 30 + 3 (the same share of the charge).
    await db.booking.update({ where: { reference: "APL-MATCH001" }, data: { serviceChargeMinor: 1_000 } });
    await db.booking.update({ where: { reference: "APL-EXPENSE1" }, data: { serviceChargeMinor: 1_000 } });
    await db.ledgerEntry.updateMany({ where: { bookingRef: "APL-MATCH001", amountCents: -10_000 }, data: { amountCents: -11_000 } });
    await db.ledgerEntry.updateMany({ where: { bookingRef: "APL-EXPENSE1", type: "CHARGE" }, data: { amountCents: -11_000 } });
    await db.ledgerEntry.updateMany({ where: { bookingRef: "APL-EXPENSE1", type: "REFUND" }, data: { amountCents: 7_700 } });
    await uploadNovember();
    const report = await reconciliationReport(NOV, "expedia");
    const row = (ref: string) => report.rows.find((r) => r.reference === ref)!;
    expect(row("APL-MATCH001")).toMatchObject({ agencyPaidMinor: 11_000, serviceChargeMinor: 1_000, supplierBilledMinor: 10_000, differenceMinor: 0, result: "match" });
    expect(row("APL-EXPENSE1")).toMatchObject({ agencyPaidMinor: 3_300, serviceChargeMinor: 300, supplierBilledMinor: 3_000, differenceMinor: 0, result: "match" });
    expect(report.totals.serviceChargeMinor).toBe(1_300);
  });

  it("the CSV has every row and the totals; text cannot become a spreadsheet formula", async () => {
    await uploadNovember();
    await db.agency.update({ where: { id: "A" }, data: { name: "=HYPERLINK(\"x\")" } });
    const csv = await reconciliationCsv(NOV, "expedia");
    const lines = csv.replace(/^﻿/, "").trim().split("\n");
    expect(lines[0]).toBe('"Booking","Itinerary","Agency","Hotel","Status","Agency paid this month (net)","Apolles service charge this month","Supplier billed this month","Difference to date","Change this month","Result"');
    expect(lines).toContain('"APL-EXPENSE1","IT-2","\'=HYPERLINK(""x"")","Hotel APL-EXPENSE1","Cancelled",20.00,0.00,30.00,10.00,10.00,"Apolles expense"');
    expect(lines).toContain('"UNKNOWN-9","","","","Line 4",,,5.00,,,"Not found in Apolles"');
    expect(lines.at(-1)).toBe('"Total","","","","",320.00,0.00,130.00,-190.00,-190.00,"Apolles expense this month 10.00"');
  });

  it("refuses a bad month or supplier when reading", async () => {
    await expect(reconciliationReport("2026-1", "expedia")).rejects.toThrow();
    await expect(reconciliationReport(NOV, "x")).rejects.toThrow();
  });
});
