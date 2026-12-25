import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import { SearchInputInvalid, SearchRateLimited } from "@/server/search/errors";
import { SupplierRequestRejected, SupplierTimeout } from "@/server/supplier/expedia/client";
import type { AvailabilityQuery, Offer, PropertyOffers, SupplierAdapter, SupplierContext } from "@/server/supplier/types";
import { resetTestDb } from "@/test/db";
import { seedRateLimit } from "@/test/rate-limit";
import {
  ADMIN_SEARCH_RATE_LIMIT,
  cleanupAdminSearches,
  getAdminSearch,
  getAdminSearchHotel,
  listAdminSearchHotels,
  listAdminSearches,
  runAdminSearch,
} from "./own-search";

// The admin's own search (owner decision 2026-12-14, docs/plans/2026-12-14-admin-own-search.md):
// every supplier asked on its own, every rate kept (also those the merge drops), who won, and
// per supplier the time, the outcome and the counts.

const NOW = new Date("2027-03-01T10:00:00.000Z");
const ASK = { destinationId: "paris", checkin: "2027-04-10", checkout: "2027-04-12", adults: 2, childAges: [] as number[], countryCode: "IL", nationality: "FR" };
const ADMIN = { userId: "admin", supplierContext: { customerIp: "203.0.113.9" } };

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

function supplier(respond: (q: AvailabilityQuery) => PropertyOffers[] | Promise<PropertyOffers[]>) {
  const searchAvailability = vi.fn(async (...args: [AvailabilityQuery, SupplierContext]) => respond(args[0]));
  return { adapter: { searchAvailability, priceCheck: vi.fn() } as unknown as SupplierAdapter, searchAvailability };
}

async function seed(count = 3) {
  await db.user.create({ data: { id: "admin", email: "admin@t.local", name: "Admin", role: "ADMIN" } });
  await db.user.create({ data: { id: "admin2", email: "second@t.local", name: "Admin 2", role: "ADMIN" } });
  await db.destination.create({ data: { id: "paris", name: "Paris", nameFull: "Paris, France", type: "city", countryCode: "FR", propertyCount: count, seenRunId: "r" } });
  for (let i = 1; i <= count; i++) {
    await db.property.create({ data: { id: String(i), name: `Hotel ${i}`, city: "Paris", countryCode: "FR", rank: i, expediaCollect: true, active: true, catalogSeenRunId: "r" } });
    await db.destinationProperty.create({ data: { destinationId: "paris", propertyId: String(i) } });
  }
}

// Expedia: hotel 1 has a breakfast rate (200) and a room-only rate that cannot be cancelled free
// (150); hotel 2 a breakfast rate (300). Hotelbeds: hotel 1 the same breakfast rate for 180 (it
// wins), hotel 2 the same for 300 (a tie: the main supplier's stays), hotel 3 a twin (100).
const expediaOffers = (q: AvailabilityQuery): PropertyOffers[] =>
  [
    { propertyId: "1", offers: [offer("1", 20_000), offer("1", 15_000, { amenities: [], refundable: false, cancelPenalties: [{ start: "2027-03-01T00:00:00Z", end: "2027-04-10T00:00:00Z", amount: null, nights: null, percent: "100%" }] })] },
    { propertyId: "2", offers: [offer("2", 30_000)] },
    { propertyId: "99", offers: [offer("99", 1)] }, // a hotel not asked for: left out
  ].filter((p) => q.propertyIds.includes(p.propertyId) || p.propertyId === "99");
const hotelbedsOffers = (q: AvailabilityQuery): PropertyOffers[] =>
  [
    { propertyId: "1", offers: [offer("1", 18_000, { roomName: "DOUBLE DELUXE", amenities: ["Breakfast included"], supplier: "hotelbeds" })] },
    { propertyId: "2", offers: [offer("2", 30_000, { roomName: "double deluxe", supplier: "hotelbeds" })] },
    { propertyId: "3", offers: [offer("3", 10_000, { roomName: "Twin", supplier: "hotelbeds" })] },
  ].filter((p) => q.propertyIds.includes(p.propertyId));

describe("the admin's own search", () => {
  beforeEach(async () => {
    await resetTestDb();
    await seed();
  });

  it("asks every supplier on its own, with the same question, and marks its supplier calls with the search", async () => {
    const expedia = supplier(expediaOffers);
    const hotelbeds = supplier(hotelbedsOffers);
    const { id } = await runAdminSearch(ADMIN, ASK, { suppliers: [{ id: "expedia", adapter: expedia.adapter }, { id: "hotelbeds", adapter: hotelbeds.adapter }], now: NOW });
    const expected = { propertyIds: ["1", "2", "3"], checkin: "2027-04-10", checkout: "2027-04-12", occupancies: [{ adults: 2, childAges: [] }], countryCode: "IL", nationality: "FR" };
    expect(expedia.searchAvailability).toHaveBeenCalledWith(expected, { customerIp: "203.0.113.9", logRef: id });
    expect(hotelbeds.searchAvailability).toHaveBeenCalledWith(expected, { customerIp: "203.0.113.9", logRef: id });

    const search = await getAdminSearch(id);
    expect(search).toMatchObject({ id, adminEmail: "admin@t.local", hotelCount: 3, query: { destinationId: "paris", place: "Paris, France", checkin: "2027-04-10", checkout: "2027-04-12", adults: 2, childAges: [], countryCode: "IL", nationality: "FR" } });
    expect(search?.suppliers.map(({ durationMs, ...rest }) => [rest, Number.isInteger(durationMs) && durationMs >= 0])).toEqual([
      [{ supplier: "expedia", outcome: "ok", hotels: 2, rooms: 3, calls: 0 }, true],
      [{ supplier: "hotelbeds", outcome: "ok", hotels: 3, rooms: 3, calls: 0 }, true],
    ]);
  });

  it("keeps every supplier's price for each room side by side, with the one the merge keeps", async () => {
    const { id } = await runAdminSearch(ADMIN, ASK, { suppliers: [{ id: "expedia", adapter: supplier(expediaOffers).adapter }, { id: "hotelbeds", adapter: supplier(hotelbedsOffers).adapter }], now: NOW });
    const one = await getAdminSearchHotel(id, "1");
    expect(one?.hotel).toEqual({ propertyId: "1", name: "Hotel 1", city: "Paris", starRating: null, heroImage: null, address: null });
    expect(one?.rooms.map((r) => [r.roomName, r.freeCancel, r.cells.expedia?.minor ?? null, r.cells.hotelbeds?.minor ?? null, r.winner, r.only])).toEqual([
      ["Deluxe Double Room", true, 20_000, 18_000, "hotelbeds", null],
      ["Deluxe Double Room", false, 15_000, null, null, "expedia"],
    ]);
    const two = await getAdminSearchHotel(id, "2");
    expect(two?.rooms.map((r) => [r.cells.expedia?.minor, r.cells.hotelbeds?.minor, r.winner])).toEqual([[30_000, 30_000, "expedia"]]); // a tie: the main supplier's stays
    const three = await getAdminSearchHotel(id, "3");
    expect(three?.rooms.map((r) => [r.roomName, r.only])).toEqual([["Twin", "hotelbeds"]]);
    expect(await getAdminSearchHotel(id, "99")).toBeNull();

    // The hotels, in the agents' order, with each supplier's cheapest and what an agent would see.
    const list = await listAdminSearchHotels(id, 1);
    expect(list.hotels.map((h) => [h.propertyId, h.cheapest.expedia?.minor ?? null, h.cheapest.hotelbeds?.minor ?? null, h.agentSees])).toEqual([
      ["1", 15_000, 18_000, { supplier: "expedia", minor: 15_000, currency: "USD" }],
      ["2", 30_000, 30_000, { supplier: "expedia", minor: 30_000, currency: "USD" }],
      ["3", null, 10_000, { supplier: "hotelbeds", minor: 10_000, currency: "USD" }],
    ]);
  });

  it("when the main supplier fails, agents would get an error: no rate is shown as what agents see", async () => {
    const slow = supplier(() => {
      throw new SupplierTimeout("Expedia GET /properties/availability timed out");
    });
    const { id } = await runAdminSearch(ADMIN, ASK, { suppliers: [{ id: "expedia", adapter: slow.adapter }, { id: "hotelbeds", adapter: supplier(hotelbedsOffers).adapter }], now: NOW });
    const list = await listAdminSearchHotels(id, 1);
    expect(list.hotels.map((h) => [h.propertyId, h.cheapest.hotelbeds?.minor ?? null, h.agentSees])).toEqual([
      ["1", 18_000, null],
      ["2", 30_000, null],
      ["3", 10_000, null],
    ]);
    const three = await getAdminSearchHotel(id, "3");
    expect(three?.rooms.map((r) => [r.only, r.cells.hotelbeds?.kept, r.winner])).toEqual([["hotelbeds", false, null]]);
  });

  it("decides the winner as the agents' search does: merge first, then drop rates not priced for the rooms", async () => {
    // Expedia's cheaper rate for hotel 1 has room prices that do not add up to its total: the
    // merge keeps it over Hotelbeds' 180, then the agents' search drops it, so agents see neither.
    const broken = (q: AvailabilityQuery): PropertyOffers[] => {
      const bad = offer("1", 17_000);
      return expediaOffers(q).map((p) => (p.propertyId === "1" ? { propertyId: "1", offers: [{ ...bad, roomPrices: [{ ...bad.price, total: { minor: 16_000, currency: "USD" } }] }] } : p));
    };
    const { id } = await runAdminSearch(ADMIN, ASK, { suppliers: [{ id: "expedia", adapter: supplier(broken).adapter }, { id: "hotelbeds", adapter: supplier(hotelbedsOffers).adapter }], now: NOW });
    const one = await getAdminSearchHotel(id, "1");
    expect(one?.rooms.map((r) => [r.cells.expedia?.minor ?? null, r.cells.hotelbeds?.minor ?? null, r.cells.hotelbeds?.kept, r.winner, r.only])).toEqual([[null, 18_000, false, null, "hotelbeds"]]);
    expect((await listAdminSearchHotels(id, 1)).hotels.find((h) => h.propertyId === "1")?.agentSees).toBeNull();
    expect((await getAdminSearch(id))?.suppliers[0]).toMatchObject({ supplier: "expedia", hotels: 1, rooms: 1 });
  });

  it("counts each supplier's calls in the supplier log for this search", async () => {
    const logging = supplier(async (q) => {
      const ref = (logging.searchAvailability.mock.calls[0]![1] as SupplierContext).logRef!;
      await db.supplierCallLog.create({ data: { supplier: "hotelbeds", method: "POST", path: "/v1/search", status: 200, durationMs: 5, searchRef: ref } });
      return hotelbedsOffers(q);
    });
    const { id } = await runAdminSearch(ADMIN, ASK, { suppliers: [{ id: "expedia", adapter: supplier(expediaOffers).adapter }, { id: "hotelbeds", adapter: logging.adapter }], now: NOW });
    expect((await getAdminSearch(id))?.suppliers.map((s) => [s.supplier, s.calls])).toEqual([
      ["expedia", 0],
      ["hotelbeds", 1],
    ]);
  });

  it("keeps nothing a booking could use: no price-check tokens (the supplier's codes are kept as text)", async () => {
    const { id } = await runAdminSearch(ADMIN, ASK, { suppliers: [{ id: "expedia", adapter: supplier(expediaOffers).adapter }], now: NOW });
    const stored = JSON.stringify(await db.adminSearchHotel.findMany({ where: { searchId: id } }));
    expect(stored).not.toContain("secret-token");
    expect(stored).not.toContain("priceCheckToken");
    expect(stored).toContain("rate-20000"); // shown to the admin, owner request 2026-12-25
    const one = await getAdminSearchHotel(id, "1");
    expect(one?.rates.every((r) => r.offer?.bedGroups.every((b) => b.priceCheckToken === ""))).toBe(true);
  });

  it("each rate is kept as agents see it: price lines, pay at hotel, cancellation terms, beds and the supplier's codes", async () => {
    const withFees = (q: AvailabilityQuery): PropertyOffers[] =>
      expediaOffers(q).map((p) =>
        p.propertyId === "2"
          ? {
              propertyId: "2",
              offers: [
                offer("2", 30_000, {
                  price: {
                    total: { minor: 30_000, currency: "USD" },
                    lines: [
                      { kind: "room_rate", amount: { minor: 26_000, currency: "USD" } },
                      { kind: "taxes_and_fees", amount: { minor: 4_000, currency: "USD" } },
                    ],
                    dueAtProperty: [{ kind: "resort_fee", amount: { minor: 2_000, currency: "USD" }, localAmount: { minor: 1_850, currency: "EUR" } }],
                    dueAtPropertyTotal: { minor: 2_000, currency: "USD" },
                    nights: 2,
                  },
                }),
              ],
            }
          : p,
      );
    const { id } = await runAdminSearch(ADMIN, ASK, { suppliers: [{ id: "expedia", adapter: supplier(withFees).adapter }, { id: "hotelbeds", adapter: supplier(hotelbedsOffers).adapter }], now: NOW });
    const two = await getAdminSearchHotel(id, "2");
    expect(two?.rates.map((r) => [r.supplier, r.kept, r.totalMinor])).toEqual([
      ["expedia", true, 30_000],
      ["hotelbeds", false, 30_000],
    ]);
    const shown = two!.rates[0]!.offer!;
    expect(shown).toMatchObject({ propertyId: "2", roomId: "r", rateId: "rate-30000", refundable: true, supplier: "expedia", amenities: ["Free breakfast"] });
    expect(shown.price.lines.map((l) => [l.kind, l.amount.minor])).toEqual([
      ["room_rate", 26_000],
      ["taxes_and_fees", 4_000],
    ]);
    expect(shown.price.dueAtProperty).toEqual([{ kind: "resort_fee", amount: { minor: 2_000, currency: "USD" }, localAmount: { minor: 1_850, currency: "EUR" } }]);
    expect(shown.cancelPenalties).toEqual([{ start: "2027-04-08T00:00:00Z", end: "2027-04-10T00:00:00Z", amount: { minor: 30_000, currency: "USD" }, nights: null, percent: null }]);
    expect(shown.bedGroups).toEqual([{ id: "b", description: "1 King Bed", priceCheckToken: "" }]);
    // The card of the results: the rate behind what agents see, without the supplier or a token.
    const card = (await listAdminSearchHotels(id, 1)).hotels.find((h) => h.propertyId === "2")!;
    expect(card).toMatchObject({ freeCancelAvailable: true, feesAtProperty: true, best: { otherRates: 0, offer: { rateId: "rate-30000", bedGroups: [{ id: "b", description: "1 King Bed" }] } } });
    expect(card.best!.offer).not.toHaveProperty("supplier");
  });

  it("the cards take the hotel's stars from the catalogue and its photo from the content cache, never asking a supplier", async () => {
    await db.property.update({ where: { id: "1" }, data: { starRating: "4.5" } });
    await db.propertyContentCache.create({
      data: { propertyId: "1", data: { heroImage: { url: "https://img.example/1.jpg", caption: "Front" }, address: { line1: "1 Rue A", city: "Paris", countryCode: "FR" } }, fetchedAt: NOW },
    });
    await db.propertyContentCache.create({ data: { propertyId: "2", data: { heroImage: { url: "http://insecure.example/2.jpg" } }, fetchedAt: NOW } });
    const { id } = await runAdminSearch(ADMIN, ASK, { suppliers: [{ id: "expedia", adapter: supplier(expediaOffers).adapter }], now: NOW });
    const hotels = (await listAdminSearchHotels(id, 1)).hotels;
    expect(hotels.map((h) => [h.propertyId, h.starRating, h.heroImage?.url ?? null])).toEqual([
      ["1", "4.5", "https://img.example/1.jpg"],
      ["2", null, null], // only https photos
    ]);
    expect((await getAdminSearchHotel(id, "1"))?.hotel).toMatchObject({ starRating: "4.5", address: "1 Rue A, Paris, FR" });
  });

  it("a rate whose detail is damaged keeps its price and loses only its detail; the card says pay at the hotel as agents' cards do", async () => {
    const totalOnly = (q: AvailabilityQuery): PropertyOffers[] =>
      expediaOffers(q).map((p) =>
        p.propertyId === "2" ? { propertyId: "2", offers: [offer("2", 30_000, { price: { total: { minor: 30_000, currency: "USD" }, lines: [], dueAtProperty: [], dueAtPropertyTotal: { minor: 1_000, currency: "USD" }, nights: 2 } })] } : p,
      );
    const { id } = await runAdminSearch(ADMIN, ASK, { suppliers: [{ id: "expedia", adapter: supplier(totalOnly).adapter }], now: NOW });
    expect((await listAdminSearchHotels(id, 1)).hotels.find((h) => h.propertyId === "2")?.feesAtProperty).toBe(true); // only a total due at the hotel
    const row = await db.adminSearchHotel.findFirstOrThrow({ where: { searchId: id, propertyId: "1" } });
    const rates = row.rates as Record<string, Prisma.InputJsonValue>[];
    rates[0] = { ...rates[0]!, detail: { broken: true } };
    await db.adminSearchHotel.update({ where: { id: row.id }, data: { rates } });
    const one = await getAdminSearchHotel(id, "1");
    expect(one?.rates.map((r) => [r.totalMinor, r.offer === null])).toEqual([
      [15_000, false],
      [20_000, true],
    ]);
  });

  it("a search stored before rates kept their detail still reads: its rates have no offer and its cards no rate", async () => {
    const { id } = await runAdminSearch(ADMIN, ASK, { suppliers: [{ id: "expedia", adapter: supplier(expediaOffers).adapter }], now: NOW });
    const row = await db.adminSearchHotel.findFirstOrThrow({ where: { searchId: id, propertyId: "1" } });
    const old = (row.rates as Record<string, Prisma.InputJsonValue>[]).map((rate) => {
      const copy = { ...rate };
      delete copy.detail;
      return copy;
    });
    await db.adminSearchHotel.update({ where: { id: row.id }, data: { rates: old } });
    const one = await getAdminSearchHotel(id, "1");
    expect(one?.rates.map((r) => [r.totalMinor, r.offer])).toEqual([
      [15_000, null],
      [20_000, null],
    ]);
    const card = (await listAdminSearchHotels(id, 1)).hotels.find((h) => h.propertyId === "1")!;
    expect(card).toMatchObject({ agentSees: { minor: 15_000 }, best: null });
  });

  it("a supplier that times out or refuses is recorded; the search still saves the other's prices", async () => {
    const slow = supplier(() => {
      throw new SupplierTimeout("Expedia GET /properties/availability timed out");
    });
    const refused = supplier(() => {
      throw new SupplierRequestRejected("Supplier layer POST /v1/search was refused (HTTP 400)", 400);
    });
    const { id } = await runAdminSearch(ADMIN, ASK, { suppliers: [{ id: "expedia", adapter: slow.adapter }, { id: "hotelbeds", adapter: refused.adapter }], now: NOW });
    const search = await getAdminSearch(id);
    expect(search?.suppliers.map((s) => [s.supplier, s.outcome, s.hotels, s.rooms, s.detail])).toEqual([
      ["expedia", "timeout", 0, 0, "SupplierTimeout"],
      ["hotelbeds", "refused", 0, 0, "SupplierRequestRejected"],
    ]);
    expect(search?.hotelCount).toBe(0);

    const broken = supplier(() => {
      throw new Error("boom");
    });
    const second = await runAdminSearch(ADMIN, ASK, { suppliers: [{ id: "expedia", adapter: supplier(expediaOffers).adapter }, { id: "hotelbeds", adapter: broken.adapter }], now: NOW });
    const done = await getAdminSearch(second.id);
    expect(done?.suppliers.map((s) => [s.supplier, s.outcome])).toEqual([
      ["expedia", "ok"],
      ["hotelbeds", "error"],
    ]);
    expect(done?.hotelCount).toBe(2);
  });

  it("searches one hotel by its id", async () => {
    const expedia = supplier(expediaOffers);
    const { id } = await runAdminSearch(ADMIN, { ...ASK, destinationId: undefined, propertyId: "2" }, { suppliers: [{ id: "expedia", adapter: expedia.adapter }], now: NOW });
    expect(expedia.searchAvailability.mock.calls[0]![0].propertyIds).toEqual(["2"]);
    expect((await getAdminSearch(id))?.query).toMatchObject({ propertyId: "2", place: "Hotel 2" });
  });

  it("a destination with no hotels asks no supplier", async () => {
    await db.destination.create({ data: { id: "empty", name: "Empty", nameFull: "Empty", type: "city", countryCode: "FR", propertyCount: 0, seenRunId: "r" } });
    const expedia = supplier(expediaOffers);
    const { id } = await runAdminSearch(ADMIN, { ...ASK, destinationId: "empty" }, { suppliers: [{ id: "expedia", adapter: expedia.adapter }], now: NOW });
    expect(expedia.searchAvailability).not.toHaveBeenCalled();
    expect((await getAdminSearch(id))?.suppliers).toEqual([{ supplier: "expedia", outcome: "not_asked", durationMs: 0, hotels: 0, rooms: 0, calls: 0 }]);
  });

  it("refuses bad input before asking anyone", async () => {
    const expedia = supplier(expediaOffers);
    const deps = { suppliers: [{ id: "expedia" as const, adapter: expedia.adapter }], now: NOW };
    for (const bad of [
      { ...ASK, extra: 1 },
      { ...ASK, propertyId: "1" }, // a destination and a hotel
      { ...ASK, destinationId: undefined },
      { ...ASK, checkin: "2027-02-01" },
      { ...ASK, checkout: "2027-04-10" },
      { ...ASK, adults: 0 },
      { ...ASK, childAges: [18] },
      { ...ASK, countryCode: "XX" },
      { ...ASK, nationality: "il" },
      { ...ASK, destinationId: "nowhere" },
      "not an object",
    ]) {
      await expect(runAdminSearch(ADMIN, bad, deps), JSON.stringify(bad)).rejects.toBeInstanceOf(SearchInputInvalid);
    }
    expect(expedia.searchAvailability).not.toHaveBeenCalled();
    expect(await db.adminSearch.count()).toBe(0);
  });

  it("each admin may run a limited number of searches a minute", async () => {
    await seedRateLimit("admin-search:user:admin", ADMIN_SEARCH_RATE_LIMIT.limit, ADMIN_SEARCH_RATE_LIMIT.windowMs);
    const expedia = supplier(expediaOffers);
    await expect(runAdminSearch(ADMIN, ASK, { suppliers: [{ id: "expedia", adapter: expedia.adapter }], now: NOW })).rejects.toBeInstanceOf(SearchRateLimited);
    expect(expedia.searchAvailability).not.toHaveBeenCalled();
  });

  it("the history lists every admin's searches, newest first, in pages", async () => {
    const deps = (minute: number) => ({ suppliers: [{ id: "expedia" as const, adapter: supplier(expediaOffers).adapter }], now: new Date(NOW.getTime() + minute * 60_000) });
    const a = await runAdminSearch(ADMIN, ASK, deps(0));
    const b = await runAdminSearch({ ...ADMIN, userId: "admin2" }, ASK, deps(1));
    const c = await runAdminSearch(ADMIN, ASK, deps(2));
    const first = await listAdminSearches({}, 2);
    expect(first.rows.map((r) => [r.id, r.adminEmail, r.place])).toEqual([
      [c.id, "admin@t.local", "Paris, France"],
      [b.id, "second@t.local", "Paris, France"],
    ]);
    expect(first.rows[0]?.suppliers).toEqual([{ supplier: "expedia", outcome: "ok" }]);
    const rest = await listAdminSearches({ cursor: first.nextCursor ?? "" }, 2);
    expect(rest).toEqual({ rows: [expect.objectContaining({ id: a.id })], nextCursor: null });
    expect(await getAdminSearch("x".repeat(65))).toBeNull();
  });

  it("a search is kept 90 days: older ones go with their hotels; one exactly 90 days old stays", async () => {
    const deps = (at: Date) => ({ suppliers: [{ id: "expedia" as const, adapter: supplier(expediaOffers).adapter }], now: at });
    const old = await runAdminSearch(ADMIN, ASK, deps(NOW));
    const edge = await runAdminSearch(ADMIN, ASK, deps(new Date(NOW.getTime() + 1)));
    await db.adminSearch.update({ where: { id: old.id }, data: { createdAt: new Date(NOW.getTime() - 1) } });
    await db.adminSearch.update({ where: { id: edge.id }, data: { createdAt: NOW } });
    const later = new Date(NOW.getTime() + 90 * 86_400_000);
    expect(await cleanupAdminSearches(later)).toBe(1);
    expect((await db.adminSearch.findMany({ select: { id: true } })).map((r) => r.id)).toEqual([edge.id]);
    expect(await db.adminSearchHotel.count({ where: { searchId: old.id } })).toBe(0);
  });
});
