import { requireAdmin } from "@/server/auth/guards";
import { hitRateLimit } from "@/server/rate-limit";
import { suggestDestinations, suggestHotels } from "@/server/search/destinations";

// Suggestions for the admin's search box (owner decision 2026-12-14): the same destinations and
// hotels as the agents' box, for admins only; 120 a minute per admin.
const PER_ADMIN = { limit: 120, windowMs: 60_000 };

export async function GET(request: Request): Promise<Response> {
  const { userId } = await requireAdmin();
  if (!(await hitRateLimit(`destinations:admin:${userId}`, PER_ADMIN.limit, PER_ADMIN.windowMs)).allowed) {
    return Response.json({ destinations: [], hotels: [] }, { status: 429, headers: { "Cache-Control": "no-store" } });
  }
  const q = (new URL(request.url).searchParams.get("q") ?? "").slice(0, 60);
  const [destinations, hotels] = await Promise.all([suggestDestinations(q, 8), suggestHotels(q, 6)]);
  return Response.json({ destinations, hotels }, { headers: { "Cache-Control": "no-store" } });
}
