import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requireAdmin } from "@/server/auth/guards";
import { listLiveSearches, searchForAdmin } from "@/server/admin/searches";
import { db } from "@/server/db";
import { listResults, startSearch } from "@/server/search/search";
import { resetTestDb } from "@/test/db";
import { seedRateLimit } from "@/test/rate-limit";

vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));
vi.mock("@/server/auth/guards", () => ({ requireAdmin: vi.fn(), requireAgent: vi.fn(() => Promise.reject(new Error("NEXT_REDIRECT:/login"))) }));

function isoDaysFromNow(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

// Marks stored rate 0 of a hotel as the second supplier's (as the two-supplier search stores it).
async function markHotelbeds(snapshotId: string, propertyId: string): Promise<void> {
  const where = { snapshotId_propertyId: { snapshotId, propertyId } };
  const hotel = await db.searchHotel.findUniqueOrThrow({ where });
  const offers = (hotel.offers as Record<string, unknown>[]).map((offer, i) => (i === 0 ? { ...offer, supplier: "hotelbeds" } : offer));
  await db.searchHotel.update({ where, data: { offers: offers as never } });
}

async function search(agencyId = "A"): Promise<string> {
  const input = { destinationId: "paris", checkin: isoDaysFromNow(10), checkout: isoDaysFromNow(12), rooms: [{ adults: 2, childAges: [] }] };
  return (await startSearch({ agencyId, userId: `u-${agencyId}`, supplierContext: {} }, input)).snapshotId;
}

// Owner decision 2026-12-01 (docs/plans/2026-12-01-admin-supplier-tag-and-search-screens.md):
// an admin opens an agent's search to look at it only, with the supplier of every rate.
describe("the admin's read-only view of an agent's search", () => {
  beforeEach(async () => {
    await resetTestDb();
    vi.stubEnv("SUPPLIER_MODE", "fake");
    vi.mocked(requireAdmin).mockResolvedValue({ userId: "admin" });
    for (const id of ["A", "B"]) {
      await db.agency.create({ data: { id, name: `Agency ${id}`, country: "IL", bankReference: `APL-${id}` } });
      await db.user.create({ data: { id: `u-${id}`, email: `${id.toLowerCase()}@t.local`, name: `Agent ${id}`, role: "AGENT", agencyId: id } });
    }
    await db.destination.create({ data: { id: "paris", name: "Paris", nameFull: "Paris, Ile-de-France, France", type: "city", countryCode: "FR", propertyCount: 2, seenRunId: "r" } });
    for (const id of ["11", "12"]) {
      await db.property.create({ data: { id, name: `Hotel ${id}`, city: "Paris", countryCode: "FR", rank: Number(id), expediaCollect: true, active: true, catalogSeenRunId: "r" } });
      await db.destinationProperty.create({ data: { destinationId: "paris", propertyId: id } });
    }
  });
  afterEach(() => vi.unstubAllEnvs());

  const renderList = async (params: Record<string, string> = {}) => {
    const { default: Page } = await import("./admin/searches/page");
    return renderToStaticMarkup(await Page({ searchParams: Promise.resolve(params) }));
  };
  const renderResults = async (id: string, params: Record<string, string> = {}) => {
    const { default: Page } = await import("./admin/searches/[id]/page");
    return renderToStaticMarkup(await Page({ params: Promise.resolve({ id }), searchParams: Promise.resolve(params) }));
  };
  const renderHotel = async (id: string, propertyId = "11") => {
    const { default: Page } = await import("./admin/searches/[id]/hotels/[propertyId]/page");
    return renderToStaticMarkup(await Page({ params: Promise.resolve({ id, propertyId }), searchParams: Promise.resolve({}) }));
  };

  it("lists the searches that are still kept, of every agency, newest first, and leaves out the expired ones", async () => {
    const first = await search("A");
    const second = await search("B");
    const old = await search("A");
    await db.searchSnapshot.update({ where: { id: old }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await db.searchSnapshot.update({ where: { id: first }, data: { createdAt: new Date(Date.now() - 60_000), expiresAt: new Date(Date.now() + 29 * 60_000) } });
    const page = await listLiveSearches({});
    expect(page.rows.map((r) => r.id)).toEqual([second, first]);
    expect(page.rows[0]).toMatchObject({ agencyName: "Agency B", agentEmail: "b@t.local", destination: "Paris, Ile-de-France, France", adults: 2, children: 0, rooms: 1 });
    const html = await renderList();
    expect(html).toContain("Agency A");
    expect(html).toContain("Agency B");
    expect(html).toContain(`href="/admin/searches/${first}"`);
    expect(html).not.toContain(`href="/admin/searches/${old}"`);
    expect(html).toContain("Paris, Ile-de-France, France");
  });

  it("the list pages with a cursor", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const id = await search("A");
      await db.searchSnapshot.update({ where: { id }, data: { createdAt: new Date(Date.now() - i * 60_000), expiresAt: new Date(Date.now() + (30 - i) * 60_000) } });
      ids.push(id);
    }
    const page = await listLiveSearches({}, new Date(), 2);
    expect(page.rows.map((r) => r.id)).toEqual(ids.slice(0, 2));
    expect(page.nextCursor).toBe(ids[1]);
    const rest = await listLiveSearches({ cursor: page.nextCursor ?? "" }, new Date(), 2);
    expect(rest.rows.map((r) => r.id)).toEqual([ids[2]]);
    expect(rest.nextCursor).toBeNull();
  });

  it("no searches: says so", async () => {
    expect(await renderList()).toContain("No agent has searched in the last 30 minutes.");
  });

  it("the supplier of a rate reaches the results only when the admin view asks for it", async () => {
    const id = await search("A");
    await markHotelbeds(id, "11");
    const options = { sort: "recommended" as const };
    const agent = await listResults("A", id, options);
    expect(JSON.stringify(agent)).not.toContain("hotelbeds");
    for (const hotel of agent?.hotels ?? []) expect(hotel.best).not.toHaveProperty("supplier");
    const admin = await listResults("A", id, options, new Date(), { withSupplier: true });
    expect(admin?.hotels.find((h) => h.propertyId === "11")?.best?.supplier).toBe("hotelbeds");
    expect(admin?.hotels.find((h) => h.propertyId === "12")?.best?.supplier).toBe("expedia");
    for (const hotel of admin?.hotels ?? []) expect(hotel.best?.offer).not.toHaveProperty("supplier");
  });

  it("results: every card has its supplier tag, and nothing to book or change", async () => {
    const id = await search("A");
    await markHotelbeds(id, "11");
    const html = await renderResults(id);
    expect(html).toContain("Agency A");
    expect(html).toContain("a@t.local");
    expect(html).toMatch(/<span data-supplier-tag[^>]*>Hotelbeds<\/span>/);
    expect(html).toMatch(/<span data-supplier-tag[^>]*>Fake<\/span>/);
    expect(html.match(/data-supplier-tag/g)).toHaveLength(2);
    expect(html).toContain(`href="/admin/searches/${id}/hotels/11"`);
    for (const word of ["<form", "<button", "Book this room", "Add to quote", "/book/new", 'href="/search']) expect(html, word).not.toContain(word);
    // Never the price-check tokens.
    expect(html).not.toContain("fake-11");
  });

  it("rooms: every rate row has its supplier, and nothing to book or change", async () => {
    const id = await search("A");
    await markHotelbeds(id, "11");
    const html = await renderHotel(id);
    expect(html).toMatch(/<th[^>]*>Supplier<\/th>/);
    const tags = [...html.matchAll(/<td data-label="Supplier"[^>]*><span data-supplier-tag[^>]*>([^<]+)<\/span>/g)].map((m) => m[1]);
    expect(tags.sort()).toEqual(["Fake", "Fake", "Hotelbeds"]);
    expect(html).toContain("Standard Double Room");
    expect(html).toContain(`href="/admin/searches/${id}"`);
    for (const word of ["<form", "<button", "<select", ">Book</button>", "Add to quote", "/book/new", "fake-11", 'href="/search']) expect(html, word).not.toContain(word);
  });

  it("with the real main supplier the tag says Expedia", async () => {
    const id = await search("A");
    await markHotelbeds(id, "11");
    vi.stubEnv("SUPPLIER_MODE", "");
    const html = await renderResults(id);
    expect(html).toMatch(/<span data-supplier-tag[^>]*>Expedia<\/span>/);
    expect(html).toMatch(/<span data-supplier-tag[^>]*>Hotelbeds<\/span>/);
    expect(html).not.toContain(">Fake<");
  });

  it("only an admin: every page checks the admin session before it reads anything", async () => {
    const id = await search("A");
    vi.mocked(requireAdmin).mockRejectedValue(new Error("NEXT_REDIRECT:/login"));
    await expect(renderList()).rejects.toThrow("NEXT_REDIRECT:/login");
    await expect(renderResults(id)).rejects.toThrow("NEXT_REDIRECT:/login");
    await expect(renderHotel(id)).rejects.toThrow("NEXT_REDIRECT:/login");
  });

  it("a search that does not exist is not found; a hotel that is not in the search is not found", async () => {
    const id = await search("A");
    expect(await searchForAdmin("nope")).toBeNull();
    expect(await searchForAdmin("x".repeat(65))).toBeNull();
    await expect(renderResults("nope")).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(renderHotel("nope")).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(renderHotel(id, "999")).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("an expired search says so, with no rates", async () => {
    const id = await search("A");
    await db.searchSnapshot.update({ where: { id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const results = await renderResults(id);
    expect(results).toContain("This search expired");
    expect(results).not.toContain("Hotel 11");
    const hotel = await renderHotel(id);
    expect(hotel).toContain("This search expired");
    expect(hotel).not.toContain("Standard Double Room");
  });

  it("an admin's views never use up the agency's own limit for hotel pages", async () => {
    const id = await search("A");
    await renderHotel(id);
    expect(await db.rateLimitBucket.count({ where: { key: "hotel:agency:A" } })).toBe(0);
    expect(await db.rateLimitBucket.count({ where: { key: "hotel:user:admin" } })).toBe(1);
    await db.rateLimitBucket.deleteMany({ where: { key: "hotel:user:admin" } });
    await seedRateLimit("hotel:user:admin", 120, 60_000);
    expect(await renderHotel(id)).toContain("Too many hotel pages opened. Wait a minute and try again.");
  });

  it("the header has a Searches tab", async () => {
    const { AdminHeader } = await import("@/components/AdminHeader");
    expect(renderToStaticMarkup(<AdminHeader active="searches" />)).toMatch(/<a[^>]*href="\/admin\/searches"[^>]*aria-current="page"|<a[^>]*aria-current="page"[^>]*href="\/admin\/searches"/);
  });
});
