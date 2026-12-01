import { db } from "@/server/db";
import { readStoredSearch } from "@/server/search/search";

// The admin's read-only view of agents' searches (owner decision 2026-12-01,
// docs/plans/2026-12-01-admin-supplier-tag-and-search-screens.md): an admin has no agency and
// cannot search or book, but can open a search an agent ran, to see which supplier each rate is
// from. A search is kept for 30 minutes, so the list holds the searches of the last 30 minutes.
// The callers check requireAdmin(). Nothing here changes anything.

const TAKE = 50;

export type LiveSearch = {
  id: string;
  agencyName: string;
  agentEmail: string;
  destination: string; // the destination's full name, or the hotel's name for a search of one hotel
  checkin: string;
  checkout: string;
  rooms: number;
  adults: number;
  children: number;
  createdAt: Date;
};

// The searches still kept (not expired), every agency's, newest first (index expiresAt: a search
// expires 30 minutes after it ran, so that is also the order they ran in). Pages with a cursor
// (the id of the last row). The names of agencies, agents, destinations and hotels are read in
// one query each for the page, never one by one.
export async function listLiveSearches(opts: { cursor?: string }, now: Date = new Date(), take: number = TAKE): Promise<{ rows: LiveSearch[]; nextCursor: string | null }> {
  const cursor =
    opts.cursor && opts.cursor.length <= 64 ? ((await db.searchSnapshot.findUnique({ where: { id: opts.cursor }, select: { id: true } })) ?? undefined) : undefined;
  const found = await db.searchSnapshot.findMany({
    where: { expiresAt: { gt: now } },
    orderBy: [{ expiresAt: "desc" }, { id: "desc" }],
    take: take + 1,
    ...(cursor ? { cursor, skip: 1 } : {}),
    select: { id: true, agencyId: true, userId: true, query: true, createdAt: true },
  });
  const page = found.slice(0, take).map((row) => ({ row, asked: readStoredSearch(row.query) }));
  const ids = (values: (string | null | undefined)[]) => [...new Set(values.filter((v): v is string => typeof v === "string"))];
  const [agencies, users, destinations, properties] = await Promise.all([
    db.agency.findMany({ where: { id: { in: ids(page.map((p) => p.row.agencyId)) } }, select: { id: true, name: true } }),
    db.user.findMany({ where: { id: { in: ids(page.map((p) => p.row.userId)) } }, select: { id: true, email: true } }),
    db.destination.findMany({ where: { id: { in: ids(page.map((p) => p.asked?.destinationId)) } }, select: { id: true, nameFull: true } }),
    db.property.findMany({ where: { id: { in: ids(page.map((p) => p.asked?.propertyId)) } }, select: { id: true, name: true } }),
  ]);
  const agencyName = new Map(agencies.map((a) => [a.id, a.name]));
  const agentEmail = new Map(users.map((u) => [u.id, u.email]));
  const destinationName = new Map(destinations.map((d) => [d.id, d.nameFull]));
  const hotelName = new Map(properties.map((p) => [p.id, p.name]));
  return {
    rows: page.map(({ row, asked }) => ({
      id: row.id,
      agencyName: agencyName.get(row.agencyId) ?? "",
      agentEmail: agentEmail.get(row.userId) ?? "",
      destination: (asked?.propertyId ? hotelName.get(asked.propertyId) : undefined) ?? (asked ? destinationName.get(asked.destinationId) : undefined) ?? "",
      checkin: asked?.checkin ?? "",
      checkout: asked?.checkout ?? "",
      rooms: asked?.rooms.length ?? 0,
      adults: asked?.rooms.reduce((n, r) => n + r.adults, 0) ?? 0,
      children: asked?.rooms.reduce((n, r) => n + r.childAges.length, 0) ?? 0,
      createdAt: row.createdAt,
    })),
    nextCursor: found.length > take ? (found[take - 1]?.id ?? null) : null,
  };
}

// Whose search this is: the admin pages read the search itself through the search service with
// this agencyId (it comes from the stored search, never from the request). null: no such search.
export async function searchForAdmin(snapshotId: string): Promise<{ agencyId: string; agencyName: string; agentEmail: string } | null> {
  if (typeof snapshotId !== "string" || snapshotId.length === 0 || snapshotId.length > 64) return null;
  const snapshot = await db.searchSnapshot.findUnique({ where: { id: snapshotId }, select: { agencyId: true, userId: true } });
  if (!snapshot) return null;
  const [agency, user] = await Promise.all([
    db.agency.findUnique({ where: { id: snapshot.agencyId }, select: { name: true } }),
    db.user.findUnique({ where: { id: snapshot.userId }, select: { email: true } }),
  ]);
  return { agencyId: snapshot.agencyId, agencyName: agency?.name ?? "", agentEmail: user?.email ?? "" };
}
