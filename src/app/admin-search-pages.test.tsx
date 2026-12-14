import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runAdminSearch } from "@/server/admin/own-search";
import { requireAdmin } from "@/server/auth/guards";
import { db } from "@/server/db";
import { SupplierTimeout } from "@/server/supplier/expedia/client";
import type { Offer, PropertyOffers, SupplierAdapter } from "@/server/supplier/types";
import { resetTestDb } from "@/test/db";

// The admin's own search pages (owner decision 2026-12-14, docs/plans/2026-12-14-admin-own-search.md):
// admins only; each supplier's price side by side, who wins, how each supplier answered, a link
// to its calls in the supplier log, and the list of earlier searches.

vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/server/auth/guards", () => ({ requireAdmin: vi.fn() }));

const NOW = new Date("2027-03-01T10:00:00.000Z");
const ASK = { destinationId: "paris", checkin: "2027-04-10", checkout: "2027-04-12", adults: 2, childAges: [] as number[], countryCode: "IL", nationality: "FR" };

function offer(propertyId: string, total: number, over: Partial<Offer> = {}): Offer {
  const price = { total: { minor: total, currency: "USD" }, lines: [], dueAtProperty: [], dueAtPropertyTotal: null, nights: 2 };
  return {
    propertyId,
    roomId: "r",
    roomName: "Deluxe Double Room",
    rateId: `rate-${total}`,
    refundable: true,
    bedGroups: [{ id: "b", description: "1 King Bed", priceCheckToken: `secret-token-${total}` }],
    cancelPenalties: [{ start: "2027-04-08T00:00:00Z", end: "2027-04-10T00:00:00Z", amount: { minor: total, currency: "USD" }, nights: null, percent: null }],
    nonrefundableDateRanges: [],
    amenities: ["Free breakfast"],
    price,
    roomPrices: [price],
    ...over,
  };
}

const adapter = (offers: PropertyOffers[]) => ({ searchAvailability: vi.fn(async () => offers), priceCheck: vi.fn() }) as unknown as SupplierAdapter;

// Hotel 1: Expedia 200, Hotelbeds 180 for the same room (Hotelbeds wins); a twin room only
// Hotelbeds has (120).
async function seedSearch(): Promise<string> {
  await db.user.create({ data: { id: "admin", email: "admin@t.local", name: "Admin", role: "ADMIN" } });
  await db.destination.create({ data: { id: "paris", name: "Paris", nameFull: "Paris, France", type: "city", countryCode: "FR", propertyCount: 1, seenRunId: "r" } });
  await db.property.create({ data: { id: "1", name: "Hotel Lumiere", city: "Paris", countryCode: "FR", rank: 1, expediaCollect: true, active: true, catalogSeenRunId: "r" } });
  await db.destinationProperty.create({ data: { destinationId: "paris", propertyId: "1" } });
  const { id } = await runAdminSearch({ userId: "admin", supplierContext: {} }, ASK, {
    now: NOW,
    suppliers: [
      { id: "expedia", adapter: adapter([{ propertyId: "1", offers: [offer("1", 20_000)] }]) },
      {
        id: "hotelbeds",
        adapter: adapter([{ propertyId: "1", offers: [offer("1", 18_000, { supplier: "hotelbeds" }), offer("1", 12_000, { roomName: "Twin Room", supplier: "hotelbeds" })] }]),
      },
    ],
  });
  return id;
}

describe("admin search pages", () => {
  let id: string;

  beforeEach(async () => {
    await resetTestDb();
    vi.mocked(requireAdmin).mockReset();
    vi.mocked(requireAdmin).mockResolvedValue({ userId: "admin" });
    vi.stubEnv("SUPPLIER_MODE", "expedia");
    id = await seedSearch();
  });

  afterEach(() => vi.unstubAllEnvs());

  it("every page, the form action and the suggestions route check the admin session first", async () => {
    vi.mocked(requireAdmin).mockRejectedValue(new Error("NEXT_REDIRECT:/login"));
    const { default: SearchPage } = await import("./admin/search/page");
    const { default: ResultPage } = await import("./admin/search/[id]/page");
    const { default: HotelPage } = await import("./admin/search/[id]/hotels/[propertyId]/page");
    const { adminSearchAction } = await import("./admin/search/actions");
    const { GET } = await import("./admin/search/destinations/route");
    await expect(SearchPage({ searchParams: Promise.resolve({}) })).rejects.toThrow("NEXT_REDIRECT:/login");
    await expect(ResultPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) })).rejects.toThrow("NEXT_REDIRECT:/login");
    await expect(HotelPage({ params: Promise.resolve({ id, propertyId: "1" }) })).rejects.toThrow("NEXT_REDIRECT:/login");
    await expect(adminSearchAction(null, new FormData())).rejects.toThrow("NEXT_REDIRECT:/login");
    await expect(GET(new Request("http://x/admin/search/destinations?q=par"))).rejects.toThrow("NEXT_REDIRECT:/login");
    expect(await db.adminSearch.count()).toBe(1);
  });

  it("the search page has the form and lists earlier searches with each supplier's answer", async () => {
    const { default: SearchPage } = await import("./admin/search/page");
    const html = renderToStaticMarkup(await SearchPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain('name="checkin"');
    expect(html).toContain("Earlier searches");
    expect(html).toContain(`href="/admin/search/${id}"`);
    expect(html).toContain("Paris, France");
    expect(html).toContain("Expedia: OK");
    expect(html).toContain("Hotelbeds: OK");
    expect(html).toContain("admin@t.local");
  });

  it("the result page shows each supplier's time, outcome, counts and a link to its calls", async () => {
    const { default: ResultPage } = await import("./admin/search/[id]/page");
    const html = renderToStaticMarkup(await ResultPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }));
    expect(html).toContain(`href="/admin/supplier-log?search=${id}&amp;supplier=expedia"`);
    expect(html).toContain(`href="/admin/supplier-log?search=${id}&amp;supplier=hotelbeds"`);
    expect(html).toContain(`href="/admin/search/${id}/hotels/1"`);
    expect(html).toContain("Hotel Lumiere");
    expect(html).toContain("Agents see from");
    expect(html).toContain("USD 120.00");
    expect(html).toContain("USD 200.00");
  });

  it("the hotel page puts every supplier's price side by side, the loser's too, and says who wins", async () => {
    const { default: HotelPage } = await import("./admin/search/[id]/hotels/[propertyId]/page");
    const html = renderToStaticMarkup(await HotelPage({ params: Promise.resolve({ id, propertyId: "1" }) }));
    expect(html).toContain("USD 200.00");
    expect(html).toContain("USD 180.00");
    expect(html).toMatch(/line-through[^>]*>USD 200\.00/);
    expect(html).toContain("Hotelbeds wins");
    expect(html).toContain("Only Hotelbeds");
    expect(html).not.toContain("secret-token");
  });

  it("when the main supplier failed, both pages say agents would have got an error and show no winner", async () => {
    const failing = { searchAvailability: vi.fn(async () => Promise.reject(new SupplierTimeout("Expedia timed out"))), priceCheck: vi.fn() } as unknown as SupplierAdapter;
    const { id: failed } = await runAdminSearch({ userId: "admin", supplierContext: {} }, ASK, {
      now: new Date(NOW.getTime() + 60_000),
      suppliers: [
        { id: "expedia", adapter: failing },
        { id: "hotelbeds", adapter: adapter([{ propertyId: "1", offers: [offer("1", 18_000, { supplier: "hotelbeds" })] }]) },
      ],
    });
    const { default: ResultPage } = await import("./admin/search/[id]/page");
    const { default: HotelPage } = await import("./admin/search/[id]/hotels/[propertyId]/page");
    const result = renderToStaticMarkup(await ResultPage({ params: Promise.resolve({ id: failed }), searchParams: Promise.resolve({}) }));
    expect(result).toContain("an agent searching at that moment would have got an error");
    expect(result).toContain("Timed out");
    const hotel = renderToStaticMarkup(await HotelPage({ params: Promise.resolve({ id: failed, propertyId: "1" }) }));
    expect(hotel).toContain("an agent searching at that moment would have got an error");
    expect(hotel).toContain("Not shown");
    expect(hotel).not.toContain("Only Hotelbeds");
    // The search before it, where both answered, has no such note and counts the calls.
    const ok = renderToStaticMarkup(await ResultPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }));
    expect(ok).not.toContain("would have got an error");
    expect(ok).toContain("Calls (0)");
  });

  it("an unknown search or hotel is not found", async () => {
    const { default: ResultPage } = await import("./admin/search/[id]/page");
    const { default: HotelPage } = await import("./admin/search/[id]/hotels/[propertyId]/page");
    await expect(ResultPage({ params: Promise.resolve({ id: "nope" }), searchParams: Promise.resolve({}) })).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(HotelPage({ params: Promise.resolve({ id, propertyId: "2" }) })).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("the form action refuses a search with no place and keeps what was typed", async () => {
    const { adminSearchAction } = await import("./admin/search/actions");
    const form = new FormData();
    form.set("checkin", "2027-04-10");
    const state = await adminSearchAction(null, form);
    expect(state).toMatchObject({ status: "error", message: "Choose a destination or a hotel from the list.", values: { checkin: "2027-04-10" } });
    expect(await db.adminSearch.count()).toBe(1);
  });

  it("the supplier log shows one admin search's calls, with a link back to it", async () => {
    await db.supplierCallLog.create({ data: { id: "mine", supplier: "hotelbeds", method: "POST", path: "/hotels", status: 200, durationMs: 300, searchRef: id } });
    await db.supplierCallLog.create({ data: { id: "other", supplier: "expedia", method: "GET", path: "/properties/availability", status: 200, durationMs: 400 } });
    const { default: LogPage } = await import("./admin/supplier-log/page");
    const html = renderToStaticMarkup(await LogPage({ searchParams: Promise.resolve({ search: id }) }));
    expect(html).toContain("The calls of one admin search.");
    expect(html).toContain(`href="/admin/search/${id}"`);
    expect(html).toContain('href="/admin/supplier-log/mine"');
    expect(html).not.toContain('href="/admin/supplier-log/other"');
  });
});
