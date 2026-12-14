import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminHeader } from "@/components/AdminHeader";
import { requireAdmin } from "@/server/auth/guards";
import { db } from "@/server/db";
import { resetTestDb } from "@/test/db";

// The monthly reconciliation page (owner decision 2026-12-14). The service is tested in
// src/server/admin/reconciliation.test.ts; this checks the page, the upload and the export.

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/server/auth/guards", () => ({ requireAdmin: vi.fn() }));

async function seed() {
  await db.agency.create({ data: { id: "A", name: "Agency A", country: "IL", bankReference: "APL-A" } });
  await db.user.create({ data: { id: "agent", email: "a@t.local", name: "A", role: "AGENT", agencyId: "A" } });
  await db.user.create({ data: { id: "admin", email: "admin@t.local", name: "Admin", role: "ADMIN" } });
  await db.booking.create({
    data: {
      reference: "APL-RECON001", agencyId: "A", userId: "agent", status: "CANCELLED", supplier: "expedia", supplierItineraryId: "IT-1", propertyId: "1", hotelName: "Hotel Lumiere", hotelCity: "Paris", roomId: "r", roomName: "Room", rateId: "x",
      bedGroupId: "b", bedDescription: "1 King Bed", checkin: "2026-12-10", checkout: "2026-12-12", adults: 2, childAges: [], leadGivenName: "Dana", leadFamilyName: "Levi",
      leadEmail: "d@e.co", leadPhone: "+972 501234567", guests: [], refundable: true, totalMinor: 10_000, currency: "USD", price: {}, cancelPenalties: [], nonrefundableDateRanges: [], priceCheckToken: "t",
    },
  });
  await db.ledgerEntry.create({ data: { agencyId: "A", type: "CHARGE", amountCents: -10_000, bookingRef: "APL-RECON001", reason: "c", idempotencyKey: "k1", createdAt: new Date("2026-11-03T10:00:00Z") } });
  await db.ledgerEntry.create({ data: { agencyId: "A", type: "REFUND", amountCents: 8_000, bookingRef: "APL-RECON001", reason: "r", idempotencyKey: "k2", createdAt: new Date("2026-11-20T10:00:00Z") } });
}

function upload(csv: string, fields: Record<string, string> = {}): FormData {
  const form = new FormData();
  form.set("month", fields.month ?? "2026-11");
  form.set("supplier", fields.supplier ?? "expedia");
  form.set("file", new File([csv], fields.name ?? "nov.csv", { type: "text/csv" }));
  return form;
}

describe("admin reconciliation", () => {
  beforeEach(async () => {
    await resetTestDb();
    vi.mocked(requireAdmin).mockReset();
    vi.mocked(requireAdmin).mockResolvedValue({ userId: "admin" });
    await seed();
  });

  it("has a Reconciliation tab in the admin header", () => {
    const nav = /<nav aria-label="Main"[\s\S]*?<\/nav>/.exec(renderToStaticMarkup(<AdminHeader active="reconciliation" />))?.[0] ?? "";
    const tab = /<a[^>]*href="\/admin\/reconciliation"[^>]*>Reconciliation/.exec(nav)?.[0] ?? "";
    expect(tab).toContain('aria-current="page"');
  });

  it("the page checks the admin and shows the upload form, the report, the totals and the CSV link", async () => {
    const { uploadStatementAction } = await import("./admin/reconciliation/actions");
    expect(await uploadStatementAction(null, upload("reference,amount\nIT-1,30.00\nNOPE-1,5\n"))).toEqual({ status: "success", message: "Saved nov.csv for Expedia, 2026-11: 2 lines, 1 matched to a booking, total USD 35.00." });

    vi.mocked(requireAdmin).mockClear(); // the upload above called it too: count the page alone
    const { default: Page } = await import("./admin/reconciliation/page");
    const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ month: "2026-11", supplier: "expedia" }) }));
    expect(requireAdmin).toHaveBeenCalledTimes(1);
    expect(html).toContain("Change this month");
    expect(html).toMatch(/<input[^>]*type="file"[^>]*name="file"|<input[^>]*name="file"[^>]*type="file"/);
    expect(html).toContain("APL-RECON001");
    expect(html).toContain("Apolles expense");
    expect(html).toContain("USD 10.00"); // the expense: billed 30, the agency paid 20
    expect(html).toContain("NOPE-1");
    expect(html).toContain("Not found in Apolles");
    expect(html).toContain('href="/admin/reconciliation/export?month=2026-11&amp;supplier=expedia"');
    expect(html).toContain("nov.csv");
  });

  it("a month without a file says so; a wrong month or supplier falls back to last month and Expedia", async () => {
    const { default: Page } = await import("./admin/reconciliation/page");
    const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ month: "2026-11", supplier: "hotelbeds" }) }));
    expect(html).toContain("No Hotelbeds file for 2026-11 yet.");
    const fallback = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({ month: "bad", supplier: "agoda" }) }));
    expect(fallback).toMatch(/<select[^>]*name="supplier"[\s\S]*?<option value="expedia" selected=""/);
  });

  it("the page and the export refuse when the admin check refuses", async () => {
    vi.mocked(requireAdmin).mockRejectedValue(new Error("NEXT_REDIRECT:/login"));
    const { default: Page } = await import("./admin/reconciliation/page");
    await expect(Page({ searchParams: Promise.resolve({}) })).rejects.toThrow("NEXT_REDIRECT");
    const { GET } = await import("./admin/reconciliation/export/route");
    await expect(GET(new Request("http://x/admin/reconciliation/export?month=2026-11&supplier=expedia"))).rejects.toThrow("NEXT_REDIRECT");
    const { uploadStatementAction } = await import("./admin/reconciliation/actions");
    await expect(uploadStatementAction(null, upload("reference,amount\nIT-1,30\n"))).rejects.toThrow("NEXT_REDIRECT");
    expect(await db.supplierStatement.count()).toBe(0);
  });

  it("the export is a CSV download, never cached", async () => {
    const { GET } = await import("./admin/reconciliation/export/route");
    const response = await GET(new Request("http://x/admin/reconciliation/export?month=2026-11&supplier=expedia"));
    expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="apolles-reconciliation-expedia-2026-11.csv"');
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toContain('"APL-RECON001"');
    const bad = await GET(new Request("http://x/admin/reconciliation/export?month=nope&supplier=expedia"));
    expect(bad.status).toBe(400);
  });

  it("the upload refuses a bad file, a big file, a wrong month or supplier, and saves nothing", async () => {
    const { uploadStatementAction } = await import("./admin/reconciliation/actions");
    const bad = await uploadStatementAction(null, upload("reference,amount\nIT-1,abc\n"));
    expect(bad).toEqual({ status: "error", message: "The file was not saved.", errors: ["Line 2: the amount must be a number in USD with at most 2 decimals, e.g. 412.80 or -35.00."] });
    expect(await uploadStatementAction(null, upload(`reference,amount\n${"x".repeat(1_000_001)}`))).toEqual({ status: "error", message: "The file is larger than 1 MB." });
    expect(await uploadStatementAction(null, upload("reference,amount\nIT-1,1\n", { month: "2026-13" }))).toMatchObject({ status: "error", message: "Choose the month and the supplier." });
    expect(await uploadStatementAction(null, upload("reference,amount\nIT-1,1\n", { supplier: "agoda" }))).toMatchObject({ status: "error", message: "Choose the month and the supplier." });
    const noFile = new FormData();
    noFile.set("month", "2026-11");
    noFile.set("supplier", "expedia");
    expect(await uploadStatementAction(null, noFile)).toEqual({ status: "error", message: "Choose the CSV file." });
    expect(await db.supplierStatement.count()).toBe(0);
  });

  it("the upload form is a client component without any supplier data; the action is a server action", () => {
    const form = readFileSync(new URL("./admin/reconciliation/upload-form.tsx", import.meta.url), "utf8");
    expect(form.startsWith('"use client";')).toBe(true);
    expect(readFileSync(new URL("./admin/reconciliation/actions.ts", import.meta.url), "utf8").startsWith('"use server";')).toBe(true);
  });
});
