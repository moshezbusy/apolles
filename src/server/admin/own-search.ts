import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { freeCancelDeadline } from "@/lib/cancellation";
import { isCountryCode } from "@/lib/countries";
import { db } from "@/server/db";
import { deleteInBatches } from "@/server/jobs/batches";
import { hitRateLimit } from "@/server/rate-limit";
import { SearchInputInvalid, SearchRateLimited } from "@/server/search/errors";
import { searchInputSchema } from "@/server/search/input";
import { cancelPenaltySchema, dateRangeSchema, pricedForRooms, storedPriceSchema, type CardOffer } from "@/server/search/search";
import { searchSuppliers } from "@/server/supplier";
import { feesAtProperty } from "@/server/supplier/price";
import { SupplierRequestRejected, SupplierTimeout } from "@/server/supplier/expedia/client";
import { mergeKey, mergeOffers } from "@/server/supplier/multi";
import { SUPPLIER_IDS, type AvailabilityQuery, type Image, type Offer, type SupplierAdapter, type SupplierContext, type SupplierId } from "@/server/supplier/types";

// The admin's own search (owner decision 2026-12-14, docs/plans/2026-12-14-admin-own-search.md,
// replacing the read-only view of agents' searches of 2026-12-01). Every supplier is asked on its
// own, at the same time, with the same question; each one's time, outcome and counts are kept,
// and every rate it offered (also those the merge would drop), marked with whether the merge
// keeps it: the merge rule itself (mergeOffers) decides, so "won" is what an agent would see.
// Nothing here can be booked: no price-check token is kept (the supplier's room and rate ids are
// kept as text, to show the admin; booking needs an agency's own search and its tokens). Since
// 2026-12-25 each rate also keeps its full price, cancellation terms and beds, so the admin's pages
// show it the way agents see it (docs/plans/2026-12-25-admin-search-agent-look.md). Agents'
// searches do not use this file. Callers check requireAdmin(). Kept 90 days (the daily cleanup).

export const ADMIN_SEARCH_DAYS = 90;
export const ADMIN_SEARCH_RATE_LIMIT = { limit: 10, windowMs: 60_000 }; // per admin: each asks every supplier for up to 250 hotels
const MAX_HOTELS = 250; // one supplier call each, like an agent's first page
const PAGE = 50;
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

export type SupplierOutcome = "ok" | "timeout" | "refused" | "error" | "not_asked";
export const OUTCOME_LABEL: Record<SupplierOutcome, string> = { ok: "OK", timeout: "Timed out", refused: "Refused", error: "Error", not_asked: "Not asked (no hotels)" };

// Per supplier: response time, outcome (and the error's kind), hotels priced, rates offered.
export type SupplierStat = z.infer<typeof statSchema>;
export type AdminSearchQuery = {
  destinationId?: string;
  propertyId?: string;
  place: string; // the destination's full name, or the hotel's name
  checkin: string;
  checkout: string;
  adults: number;
  childAges: number[];
  countryCode: string; // the point of sale
  nationality: string;
};

// ---------- reading back what was stored (a damaged row reads as nothing, never half) ----------

const supplierId = z.enum(SUPPLIER_IDS);
const statSchema = z
  .object({
    supplier: supplierId,
    outcome: z.enum(["ok", "timeout", "refused", "error", "not_asked"]),
    durationMs: z.number().int().nonnegative(),
    hotels: z.number().int().nonnegative(),
    rooms: z.number().int().nonnegative(),
    calls: z.number().int().nonnegative().optional(), // its rows in the supplier log for this search
    detail: z.string().max(80).optional(),
  })
  .strict();
const statsSchema = z.array(statSchema);
const querySchema = z
  .object({
    destinationId: z.string().optional(),
    propertyId: z.string().optional(),
    place: z.string(),
    checkin: z.string(),
    checkout: z.string(),
    adults: z.number().int(),
    childAges: z.array(z.number().int()),
    countryCode: z.string(),
    nationality: z.string(),
  })
  .strict();
// What an agent would be shown of the rate (2026-12-25); absent on searches stored before.
const detailSchema = z
  .object({
    roomId: z.string().max(100),
    rateId: z.string().max(200),
    refundable: z.boolean(),
    beds: z.array(z.object({ id: z.string().max(100), description: z.string().max(300) }).strict()).max(10),
    cancelPenalties: z.array(cancelPenaltySchema).max(20),
    nonrefundableDateRanges: z.array(dateRangeSchema).max(20),
    price: storedPriceSchema,
  })
  .strict();
const rateSchema = z
  .object({
    supplier: supplierId,
    key: z.string(),
    roomName: z.string(),
    amenities: z.array(z.string()),
    freeCancel: z.boolean(),
    totalMinor: z.number().int(),
    currency: z.string(),
    kept: z.boolean(),
    detail: detailSchema.optional().catch(undefined), // a damaged detail loses only itself, never the rate
  })
  .strict();
type StoredRate = z.infer<typeof rateSchema>;
const ratesSchema = z.array(rateSchema);

function read<T>(schema: z.ZodType<T>, raw: unknown, fallback: T): T {
  const parsed = schema.safeParse(raw);
  return parsed.success ? parsed.data : fallback;
}

// ---------- running a search ----------

const askSchema = z
  .object({
    destinationId: z.string().regex(SAFE_ID).optional(),
    propertyId: z.string().regex(SAFE_ID).optional(),
    checkin: z.string(),
    checkout: z.string(),
    adults: z.number(),
    childAges: z.array(z.number()),
    countryCode: z.string().refine(isCountryCode),
    nationality: z.string().refine(isCountryCode),
  })
  .strict()
  .refine((v) => (v.destinationId === undefined) !== (v.propertyId === undefined)); // one or the other

export type AdminSearchSupplier = { id: SupplierId; adapter: SupplierAdapter };
type Deps = { suppliers?: AdminSearchSupplier[]; now?: Date };

const INVALID = "Check the destination or hotel, the dates, the guests and the countries.";

function outcomeOf(error: unknown): { outcome: SupplierOutcome; detail: string } {
  const detail = (error instanceof Error ? error.name : "Error").slice(0, 80);
  if (error instanceof SupplierTimeout) return { outcome: "timeout", detail };
  if (error instanceof SupplierRequestRejected) return { outcome: "refused", detail };
  return { outcome: "error", detail };
}

// One supplier asked on its own. `offers` holds its answer per hotel as the supplier gave it
// (only the hotel's own rates), for the merge; the counts are of the rates an agent could be
// shown (priced for the rooms asked, plan 10).
async function askOne(supplier: AdminSearchSupplier, query: AvailabilityQuery, context: SupplierContext): Promise<{ stat: SupplierStat; offers: Map<string, Offer[]> }> {
  const offers = new Map<string, Offer[]>();
  if (query.propertyIds.length === 0) return { stat: { supplier: supplier.id, outcome: "not_asked", durationMs: 0, hotels: 0, rooms: 0 }, offers };
  const asked = new Set(query.propertyIds);
  const started = performance.now();
  try {
    const found = await supplier.adapter.searchAvailability(query, context);
    const durationMs = Math.round(performance.now() - started);
    for (const property of found) {
      if (!asked.has(property.propertyId) || offers.has(property.propertyId)) continue; // a stranger or a duplicate
      const own = property.offers.filter((o) => o.propertyId === property.propertyId).map((o) => ({ ...o, supplier: supplier.id }));
      if (own.length > 0) offers.set(property.propertyId, own);
    }
    const priced = [...offers.values()].map((list) => list.filter((o) => pricedForRooms(o, query.occupancies)).length);
    return { stat: { supplier: supplier.id, outcome: "ok", durationMs, hotels: priced.filter((n) => n > 0).length, rooms: priced.reduce((a, b) => a + b, 0) }, offers };
  } catch (error) {
    // One supplier's failure never fails the admin's search: it is what the admin came to see.
    return { stat: { supplier: supplier.id, durationMs: Math.round(performance.now() - started), hotels: 0, rooms: 0, ...outcomeOf(error) }, offers };
  }
}

function storedRate(offer: Offer, kept: boolean): StoredRate {
  return {
    supplier: offer.supplier ?? "expedia",
    key: mergeKey(offer),
    roomName: offer.roomName.slice(0, 300),
    amenities: offer.amenities.slice(0, 10).map((a) => a.slice(0, 100)),
    freeCancel: freeCancelDeadline(offer) !== null,
    totalMinor: offer.price.total.minor,
    currency: offer.price.total.currency,
    kept,
    detail: {
      roomId: offer.roomId.slice(0, 100),
      rateId: offer.rateId.slice(0, 200),
      refundable: offer.refundable,
      // Never the price-check token: nothing here can be booked.
      beds: offer.bedGroups.slice(0, 10).map((b) => ({ id: b.id.slice(0, 100), description: b.description.slice(0, 300) })),
      cancelPenalties: offer.cancelPenalties.slice(0, 20),
      nonrefundableDateRanges: offer.nonrefundableDateRanges.slice(0, 20),
      price: offer.price,
    },
  };
}

// A stored rate as an offer for the agents' rooms table and card, without any token. null for a
// rate stored before 2026-12-25 (no detail).
function offerOf(propertyId: string, rate: StoredRate): Offer | null {
  const d = rate.detail;
  if (!d) return null;
  return {
    propertyId,
    roomId: d.roomId,
    roomName: rate.roomName,
    rateId: d.rateId,
    refundable: d.refundable,
    bedGroups: d.beds.map((b) => ({ ...b, priceCheckToken: "" })),
    cancelPenalties: d.cancelPenalties,
    nonrefundableDateRanges: d.nonrefundableDateRanges,
    amenities: rate.amenities,
    price: d.price,
    roomPrices: [d.price],
    supplier: rate.supplier,
  };
}

export async function runAdminSearch(admin: { userId: string; supplierContext: SupplierContext }, raw: unknown, deps: Deps = {}): Promise<{ id: string }> {
  const now = deps.now ?? new Date();
  const ask = askSchema.safeParse(raw);
  if (!ask.success) throw new SearchInputInvalid(INVALID);
  const a = ask.data;
  // The agents' date and guest rules, as they are (one room).
  const rules = searchInputSchema(now).safeParse({ destinationId: a.destinationId ?? "hotel", checkin: a.checkin, checkout: a.checkout, rooms: [{ adults: a.adults, childAges: a.childAges }], nationality: a.nationality });
  if (!rules.success) throw new SearchInputInvalid(INVALID);
  if (!(await hitRateLimit(`admin-search:user:${admin.userId}`, ADMIN_SEARCH_RATE_LIMIT.limit, ADMIN_SEARCH_RATE_LIMIT.windowMs)).allowed) {
    throw new SearchRateLimited("Too many searches. Wait a minute and try again.");
  }

  let place: string;
  let candidates: string[];
  if (a.destinationId !== undefined) {
    const destination = await db.destination.findFirst({ where: { id: a.destinationId, active: true }, select: { id: true, nameFull: true } });
    if (!destination) throw new SearchInputInvalid("Choose a destination or a hotel from the list.");
    place = destination.nameFull;
    // The same hotels, in the same order, as an agent's search of the destination asks first.
    const rows = await db.$queryRaw<{ id: string }[]>`
      SELECT p."id" FROM "DestinationProperty" dp
      JOIN "Property" p ON p."id" = dp."propertyId"
      WHERE dp."destinationId" = ${destination.id} AND p."active" AND p."expediaCollect"
      ORDER BY p."rank" ASC NULLS LAST, p."id" ASC
      LIMIT ${MAX_HOTELS}`;
    candidates = rows.map((r) => r.id);
  } else {
    const property = await db.property.findFirst({ where: { id: a.propertyId!, active: true, expediaCollect: true }, select: { id: true, name: true } });
    if (!property) throw new SearchInputInvalid("Choose a destination or a hotel from the list.");
    place = property.name;
    candidates = [property.id];
  }

  const id = randomUUID();
  const query: AvailabilityQuery = { propertyIds: candidates, checkin: a.checkin, checkout: a.checkout, occupancies: [{ adults: a.adults, childAges: a.childAges }], countryCode: a.countryCode, nationality: a.nationality };
  const suppliers = deps.suppliers ?? searchSuppliers();
  const answers = await Promise.all(suppliers.map((s) => askOne(s, query, { ...admin.supplierContext, logRef: id })));

  // Each supplier's calls in the supplier log for this search (index searchRef): "OK" with no
  // call means the supplier was not asked (e.g. no hotel of the destination is mapped to it).
  const logged = await db.supplierCallLog.groupBy({ by: ["supplier"], where: { searchRef: id }, _count: { _all: true } });
  const calls = new Map(logged.map((row) => [row.supplier, row._count._all]));
  const stats = answers.map((answer) => ({ ...answer.stat, calls: calls.get(answer.stat.supplier) ?? 0 }));

  // What an agent would be shown, decided as the agents' search does (MultiSupplierAdapter, then
  // fetchBatch): the main supplier's failure fails the agents' whole search, so nothing is kept;
  // otherwise the merge runs on the suppliers' answers as given, and then rates not priced for the
  // rooms are dropped. Only rates priced for the rooms are stored.
  const mainOk = answers[0]?.stat.outcome === "ok";
  const priced = [...new Set(answers.flatMap((answer) => [...answer.offers.keys()]))];
  const properties = priced.length ? await db.property.findMany({ where: { id: { in: priced } }, select: { id: true, name: true, city: true } }) : [];
  const position = new Map(candidates.map((propertyId, i) => [propertyId, i]));
  const hotels = properties.flatMap((property) => {
    const [main, ...rest] = answers.map((answer) => answer.offers.get(property.id) ?? []);
    const all = [...(main ?? []), ...rest.flat()];
    const kept = new Set(mainOk ? mergeOffers(main ?? [], rest.flat()) : []);
    const rates = all.filter((offer) => pricedForRooms(offer, query.occupancies)).map((offer) => storedRate(offer, kept.has(offer)));
    if (rates.length === 0) return [];
    return [{ searchId: id, propertyId: property.id, position: position.get(property.id) ?? 0, name: property.name, city: property.city, rates: rates as unknown as Prisma.InputJsonValue }];
  });

  const stored: AdminSearchQuery = { ...(a.destinationId ? { destinationId: a.destinationId } : { propertyId: a.propertyId! }), place, checkin: a.checkin, checkout: a.checkout, adults: a.adults, childAges: a.childAges, countryCode: a.countryCode, nationality: a.nationality };
  await db.$transaction([
    db.adminSearch.create({
      data: { id, adminUserId: admin.userId, createdAt: now, query: stored, suppliers: stats as unknown as Prisma.InputJsonValue, hotelCount: hotels.length },
    }),
    db.adminSearchHotel.createMany({ data: hotels }),
  ]);
  return { id };
}

// ---------- reading ----------

export type AdminSearchView = { id: string; createdAt: Date; adminEmail: string; query: AdminSearchQuery; suppliers: SupplierStat[]; hotelCount: number };

export async function getAdminSearch(id: string): Promise<AdminSearchView | null> {
  if (typeof id !== "string" || !SAFE_ID.test(id)) return null;
  const row = await db.adminSearch.findUnique({ where: { id }, select: { id: true, createdAt: true, query: true, suppliers: true, hotelCount: true, adminUser: { select: { email: true } } } });
  if (!row) return null;
  const query = read(querySchema, row.query, null);
  if (!query) return null;
  return { id: row.id, createdAt: row.createdAt, adminEmail: row.adminUser.email, query: query as AdminSearchQuery, suppliers: read(statsSchema, row.suppliers, []), hotelCount: row.hotelCount };
}

export type AdminSearchListRow = {
  id: string;
  createdAt: Date;
  adminEmail: string;
  place: string;
  checkin: string;
  checkout: string;
  adults: number;
  children: number;
  countryCode: string;
  nationality: string;
  hotelCount: number;
  suppliers: { supplier: SupplierId; outcome: SupplierOutcome }[];
};

// Every admin's searches, newest first (index createdAt), 50 a page, with a cursor (the id of
// the last row). The admin's email comes in the same query.
export async function listAdminSearches(opts: { cursor?: string }, take: number = PAGE): Promise<{ rows: AdminSearchListRow[]; nextCursor: string | null }> {
  const cursor = opts.cursor && SAFE_ID.test(opts.cursor) ? ((await db.adminSearch.findUnique({ where: { id: opts.cursor }, select: { id: true } })) ?? undefined) : undefined;
  const found = await db.adminSearch.findMany({
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: take + 1,
    ...(cursor ? { cursor, skip: 1 } : {}),
    select: { id: true, createdAt: true, query: true, suppliers: true, hotelCount: true, adminUser: { select: { email: true } } },
  });
  const rows = found.slice(0, take).map((row) => {
    const q = read(querySchema, row.query, null);
    return {
      id: row.id,
      createdAt: row.createdAt,
      adminEmail: row.adminUser.email,
      place: q?.place ?? "",
      checkin: q?.checkin ?? "",
      checkout: q?.checkout ?? "",
      adults: q?.adults ?? 0,
      children: q?.childAges.length ?? 0,
      countryCode: q?.countryCode ?? "",
      nationality: q?.nationality ?? "",
      hotelCount: row.hotelCount,
      suppliers: read(statsSchema, row.suppliers, []).map((s) => ({ supplier: s.supplier, outcome: s.outcome })),
    };
  });
  return { rows, nextCursor: found.length > take ? (found[take - 1]?.id ?? null) : null };
}

export type AdminSearchHotelRow = {
  propertyId: string;
  name: string;
  city: string;
  cheapest: Partial<Record<SupplierId, { minor: number; currency: string }>>; // each supplier's cheapest total
  rates: Partial<Record<SupplierId, number>>; // how many rates each supplier offered
  agentSees: { supplier: SupplierId; minor: number; currency: string } | null; // the cheapest rate an agent would be shown
  // For the agents' card (2026-12-25): stars and photo from our own tables (never a supplier
  // call), and the rate behind agentSees, without any token (null for an older search).
  starRating: string | null;
  heroImage: Image | null;
  best: { offer: CardOffer; otherRates: number } | null;
  freeCancelAvailable: boolean;
  feesAtProperty: boolean;
};

function cardOffer(offer: Offer): CardOffer {
  const shown: Partial<Offer> = { ...offer };
  delete shown.supplier;
  return { ...(shown as Omit<Offer, "supplier">), bedGroups: offer.bedGroups.map((b) => ({ id: b.id, description: b.description })) };
}

function hotelRow(row: { propertyId: string; name: string; city: string; rates: unknown }, extra: { starRating: string | null; heroImage: Image | null }): AdminSearchHotelRow {
  const rates = read(ratesSchema, row.rates, []);
  const cheapest: AdminSearchHotelRow["cheapest"] = {};
  const counts: Partial<Record<SupplierId, number>> = {};
  let agentSees: AdminSearchHotelRow["agentSees"] = null;
  let bestRate: StoredRate | null = null;
  for (const rate of rates) {
    const own = cheapest[rate.supplier];
    if (!own || rate.totalMinor < own.minor) cheapest[rate.supplier] = { minor: rate.totalMinor, currency: rate.currency };
    counts[rate.supplier] = (counts[rate.supplier] ?? 0) + 1;
    if (rate.kept && (!agentSees || rate.totalMinor < agentSees.minor)) {
      agentSees = { supplier: rate.supplier, minor: rate.totalMinor, currency: rate.currency };
      bestRate = rate;
    }
  }
  const kept = rates.filter((r) => r.kept);
  const bestOffer = bestRate ? offerOf(row.propertyId, bestRate) : null;
  return {
    propertyId: row.propertyId,
    name: row.name,
    city: row.city,
    cheapest,
    rates: counts,
    agentSees,
    ...extra,
    best: bestOffer ? { offer: cardOffer(bestOffer), otherRates: kept.length - 1 } : null,
    freeCancelAvailable: kept.some((r) => r.freeCancel),
    feesAtProperty: bestRate?.detail ? feesAtProperty(bestRate.detail.price).due : false,
  };
}

// Stars from the hotel catalogue and the photo from the content cache, for a page of hotels: two
// queries, never a supplier call.
async function cardExtras(propertyIds: string[]): Promise<Map<string, { starRating: string | null; heroImage: Image | null; address: string | null }>> {
  if (propertyIds.length === 0) return new Map();
  const [properties, cached] = await Promise.all([
    db.property.findMany({ where: { id: { in: propertyIds } }, select: { id: true, starRating: true } }),
    db.propertyContentCache.findMany({ where: { propertyId: { in: propertyIds } }, select: { propertyId: true, data: true } }),
  ]);
  const content = new Map(cached.map((c) => [c.propertyId, c.data as { heroImage?: unknown; address?: unknown } | null]));
  return new Map(
    properties.map((p) => {
      const data = content.get(p.id);
      const hero = data?.heroImage as Image | undefined;
      const heroOk = !!hero && typeof hero === "object" && typeof hero.url === "string" && hero.url.startsWith("https://");
      const a = data?.address as { line1?: unknown; city?: unknown; countryCode?: unknown } | undefined;
      const address = a && typeof a === "object" ? [a.line1, a.city, a.countryCode].filter((v): v is string => typeof v === "string" && v !== "").join(", ") || null : null;
      return [p.id, { starRating: p.starRating?.toString() ?? null, heroImage: heroOk ? hero : null, address }];
    }),
  );
}

// A search's hotels in the order the agents' search asks for them (index searchId, position), 50
// a page (at most 250 hotels: 5 pages).
export async function listAdminSearchHotels(id: string, page: number): Promise<{ hotels: AdminSearchHotelRow[]; page: number; pages: number }> {
  if (!SAFE_ID.test(id)) return { hotels: [], page: 1, pages: 1 };
  const total = await db.adminSearchHotel.count({ where: { searchId: id } });
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const current = Number.isInteger(page) && page >= 1 && page <= pages ? page : 1;
  const rows = await db.adminSearchHotel.findMany({
    where: { searchId: id },
    orderBy: [{ position: "asc" }, { propertyId: "asc" }],
    skip: (current - 1) * PAGE,
    take: PAGE,
    select: { propertyId: true, name: true, city: true, rates: true },
  });
  const extras = await cardExtras(rows.map((r) => r.propertyId));
  return { hotels: rows.map((r) => hotelRow(r, { starRating: extras.get(r.propertyId)?.starRating ?? null, heroImage: extras.get(r.propertyId)?.heroImage ?? null })), page: current, pages };
}

export type RoomComparison = {
  key: string;
  roomName: string;
  amenities: string[];
  freeCancel: boolean;
  // Each supplier's cheapest rate for this room, how many it offered, and whether the merge keeps it.
  cells: Partial<Record<SupplierId, { minor: number; currency: string; rates: number; kept: boolean }>>;
  winner: SupplierId | null; // when more than one supplier has the room: the one an agent sees
  only: SupplierId | null; // when only one supplier has it
};

// A rate of the hotel as agents would see it (2026-12-25): offer is null for a rate stored before
// rates kept their detail.
export type AdminHotelRate = { supplier: SupplierId; key: string; kept: boolean; roomName: string; totalMinor: number; currency: string; offer: Offer | null };
export type AdminSearchHotelView = {
  hotel: { propertyId: string; name: string; city: string; starRating: string | null; heroImage: Image | null; address: string | null };
  rooms: RoomComparison[];
  rates: AdminHotelRate[]; // cheapest first
};

// One hotel of a search: one row per room (room type, board and free cancellation: the merge's
// own grouping), one cell per supplier; and every rate, as agents would see it.
export async function getAdminSearchHotel(id: string, propertyId: string): Promise<AdminSearchHotelView | null> {
  if (!SAFE_ID.test(id) || !SAFE_ID.test(propertyId)) return null;
  const row = await db.adminSearchHotel.findUnique({ where: { searchId_propertyId: { searchId: id, propertyId } }, select: { propertyId: true, name: true, city: true, rates: true } });
  if (!row) return null;
  const rooms = new Map<string, RoomComparison>();
  const stored = read(ratesSchema, row.rates, []);
  for (const rate of stored) {
    const room = rooms.get(rate.key) ?? { key: rate.key, roomName: rate.roomName, amenities: rate.amenities, freeCancel: rate.freeCancel, cells: {}, winner: null, only: null };
    const cell = room.cells[rate.supplier];
    room.cells[rate.supplier] = {
      minor: cell ? Math.min(cell.minor, rate.totalMinor) : rate.totalMinor,
      currency: rate.currency,
      rates: (cell?.rates ?? 0) + 1,
      kept: (cell?.kept ?? false) || rate.kept,
    };
    rooms.set(rate.key, room);
  }
  for (const room of rooms.values()) {
    const suppliers = Object.keys(room.cells) as SupplierId[];
    if (suppliers.length === 1) room.only = suppliers[0]!;
    else room.winner = suppliers.find((s) => room.cells[s]?.kept) ?? null;
  }
  const extra = (await cardExtras([row.propertyId])).get(row.propertyId);
  const rates = stored
    .map((rate) => ({ supplier: rate.supplier, key: rate.key, kept: rate.kept, roomName: rate.roomName, totalMinor: rate.totalMinor, currency: rate.currency, offer: offerOf(row.propertyId, rate) }))
    .sort((a, b) => a.totalMinor - b.totalMinor);
  return {
    hotel: { propertyId: row.propertyId, name: row.name, city: row.city, starRating: extra?.starRating ?? null, heroImage: extra?.heroImage ?? null, address: extra?.address ?? null },
    rooms: [...rooms.values()],
    rates,
  };
}

// ---------- 90 days ----------

// Admin searches older than 90 days are deleted, with their hotels, in batches. A search exactly
// 90 days old stays. Run by the daily cleanup.
export async function cleanupAdminSearches(now: Date = new Date(), opts: { batchSize?: number } = {}): Promise<number> {
  const old = { createdAt: { lt: new Date(now.getTime() - ADMIN_SEARCH_DAYS * 86_400_000) } };
  return deleteInBatches(
    opts.batchSize ?? 200,
    async (take) => (await db.adminSearch.findMany({ where: old, orderBy: { createdAt: "asc" }, select: { id: true }, take })).map((r) => r.id),
    (ids) => db.adminSearch.deleteMany({ where: { id: { in: ids }, ...old } }),
  );
}
