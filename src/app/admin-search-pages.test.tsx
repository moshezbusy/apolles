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
    await expect(HotelPage({ params: Promise.resolve({ id, propertyId: "1" }), searchParams: Promise.resolve({}) })).rejects.toThrow("NEXT_REDIRECT:/login");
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
    expect(html).toContain("USD 120.00");
    expect(html).toContain("USD 200.00");
  });

  it("the result page shows each hotel as the agents' card, with the admin's strip under it", async () => {
    const { default: ResultPage } = await import("./admin/search/[id]/page");
    const html = renderToStaticMarkup(await ResultPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }));
    // The agents' card: the price agents see (Hotelbeds' twin, 120) as the big price, for the stay.
    expect(html).toMatch(/text-\[26px\][^>]*>USD 120\.00</);
    expect(html).toContain("Total for 2 nights, 2 adults, taxes included");
    expect(html).toContain("See rooms");
    // Under it: each supplier's cheapest and who agents see.
    expect(html).toContain("data-admin-strip");
    expect(html).toMatch(/Expedia<\/span> from USD 200\.00 · 1 rate/);
    expect(html).toMatch(/Hotelbeds<\/span> from USD 120\.00 · 2 rates/);
    expect(html).toContain("Agents see Hotelbeds");
    expect(html).not.toContain("Book");
  });

  it("the agent price includes the Apolles service charge of the agency the admin picks", async () => {
    await db.platformSetting.create({ data: { id: "default", serviceChargeType: "PERCENT", serviceChargeValue: 1_000 } });
    await db.agency.create({ data: { id: "ag1", name: "Sun Travel", country: "IL", bankReference: "APL-9001", serviceChargeType: "FIXED", serviceChargeValue: 500 } });
    const { default: ResultPage } = await import("./admin/search/[id]/page");
    const { default: HotelPage } = await import("./admin/search/[id]/hotels/[propertyId]/page");
    const byDefault = renderToStaticMarkup(await ResultPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }));
    expect(byDefault).toMatch(/text-\[26px\][^>]*>USD 132\.00</); // 120 + 10%
    expect(byDefault).toContain("Default rule (10%)");
    expect(byDefault).toContain("Sun Travel (USD 5.00 per room)");
    const sun = renderToStaticMarkup(await ResultPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({ agency: "ag1" }) }));
    expect(sun).toMatch(/text-\[26px\][^>]*>USD 125\.00</); // 120 + 5 per room
    expect(sun).toContain(`href="/admin/search/${id}/hotels/1?agency=ag1"`);
    const hotel = renderToStaticMarkup(await HotelPage({ params: Promise.resolve({ id, propertyId: "1" }), searchParams: Promise.resolve({ agency: "ag1" }) }));
    expect(hotel).toContain("Net USD 180.00 + Apolles USD 5.00 = <strong");
    expect(hotel).toContain("agent pays USD 185.00");
    // An unknown agency is the default rule, never an error.
    const unknown = renderToStaticMarkup(await HotelPage({ params: Promise.resolve({ id, propertyId: "1" }), searchParams: Promise.resolve({ agency: "x' OR 1=1" }) }));
    expect(unknown).toContain("agent pays USD 198.00"); // 180 + 10%
  });

  it("the hotel page is the agents' rooms table with the rates agents see, each with the admin's strip; the dropped ones apart", async () => {
    const { default: HotelPage } = await import("./admin/search/[id]/hotels/[propertyId]/page");
    const html = renderToStaticMarkup(await HotelPage({ params: Promise.resolve({ id, propertyId: "1" }), searchParams: Promise.resolve({}) }));
    const [seen = "", rest = ""] = html.split("Not shown to agents <span");
    // Agents see Hotelbeds' 180 and its twin (120); Expedia's 200 for the same room is dropped.
    expect(seen).toContain("Room options agents see");
    expect(seen).toContain("Free cancellation");
    expect(seen).toMatch(/Hotelbeds<\/span><span[^>]*>Wins/);
    expect(seen).toMatch(/Hotelbeds<\/span><span[^>]*>Only Hotelbeds/);
    expect(seen).toContain("room r · rate rate-18000 · beds b");
    expect(rest).toMatch(/Expedia<\/span><span[^>]*>Loses to Hotelbeds/);
    expect(rest).toContain("rate rate-20000");
    expect(html).toContain("Every supplier side by side");
    expect(html).not.toContain("secret-token");
    expect(html).not.toMatch(/>Book</);
  });

  it("a dearer rate of the winning supplier is not said to lose to its own supplier", async () => {
    const { id: two } = await runAdminSearch({ userId: "admin", supplierContext: {} }, ASK, {
      now: new Date(NOW.getTime() + 60_000),
      suppliers: [
        { id: "expedia", adapter: adapter([{ propertyId: "1", offers: [offer("1", 17_000), offer("1", 19_000)] }]) },
        { id: "hotelbeds", adapter: adapter([{ propertyId: "1", offers: [offer("1", 18_000, { supplier: "hotelbeds" })] }]) },
      ],
    });
    const { default: HotelPage } = await import("./admin/search/[id]/hotels/[propertyId]/page");
    const html = renderToStaticMarkup(await HotelPage({ params: Promise.resolve({ id: two, propertyId: "1" }), searchParams: Promise.resolve({}) }));
    expect(html).not.toMatch(/Expedia<\/span><span[^>]*>Loses to Expedia/);
    expect(html).toMatch(/Expedia<\/span><span[^>]*>A cheaper Expedia rate wins/);
    expect(html).toMatch(/Hotelbeds<\/span><span[^>]*>Loses to Expedia/);
  });

  it("cancellation terms read as on the day of the search, not today", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-04-09T12:00:00Z")); // after the free cancellation ended (Apr 8)
    try {
      const { default: HotelPage } = await import("./admin/search/[id]/hotels/[propertyId]/page");
      const html = renderToStaticMarkup(await HotelPage({ params: Promise.resolve({ id, propertyId: "1" }), searchParams: Promise.resolve({}) }));
      const seen = html.split("Not shown to agents <span")[0] ?? "";
      expect(seen).toContain("Free cancellation");
    } finally {
      vi.useRealTimers();
    }
  });

  it("a search saved before rates kept their detail still opens, with the side-by-side prices only", async () => {
    const rows = await db.adminSearchHotel.findMany({ where: { searchId: id } });
    for (const row of rows) {
      const old = (row.rates as Record<string, unknown>[]).map((rate) => Object.fromEntries(Object.entries(rate).filter(([k]) => k !== "detail")));
      await db.adminSearchHotel.update({ where: { id: row.id }, data: { rates: old as never } });
    }
    const { default: HotelPage } = await import("./admin/search/[id]/hotels/[propertyId]/page");
    const html = renderToStaticMarkup(await HotelPage({ params: Promise.resolve({ id, propertyId: "1" }), searchParams: Promise.resolve({}) }));
    expect(html).toContain("saved before full rate details were kept");
    expect(html).toContain("Hotelbeds wins");
    const { default: ResultPage } = await import("./admin/search/[id]/page");
    expect(renderToStaticMarkup(await ResultPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }))).toContain("Hotel Lumiere");
  });

  it("the hotel page puts every supplier's price side by side, the loser's too, and says who wins", async () => {
    const { default: HotelPage } = await import("./admin/search/[id]/hotels/[propertyId]/page");
    const html = renderToStaticMarkup(await HotelPage({ params: Promise.resolve({ id, propertyId: "1" }), searchParams: Promise.resolve({}) }));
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
    const hotel = renderToStaticMarkup(await HotelPage({ params: Promise.resolve({ id: failed, propertyId: "1" }), searchParams: Promise.resolve({}) }));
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
    await expect(HotelPage({ params: Promise.resolve({ id, propertyId: "2" }), searchParams: Promise.resolve({}) })).rejects.toThrow("NEXT_NOT_FOUND");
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
