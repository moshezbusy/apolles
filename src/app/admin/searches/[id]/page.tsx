import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { alertInfo, btnSecondary, emptyState, link, pageTitle } from "@/components/ui";
import { shortDate, stayText } from "@/app/(agent)/search/parts";
import { ResultCard } from "@/app/(agent)/search/result-card";
import { searchForAdmin } from "@/server/admin/searches";
import { requireAdmin } from "@/server/auth/guards";
import { parseListOptions } from "@/server/search/list-options";
import { listResults, searchSummary } from "@/server/search/search";
import { supplierLabel } from "@/server/supplier/label";

export const metadata: Metadata = { title: "Search · Admin · Apolles", robots: { index: false, follow: false } };

type Params = Promise<{ id: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const PAGE_SIZE = 20;

// Admin: the results of one agent's search, as the agent sees them, read only (owner decision
// 2026-12-01). Each card carries the supplier of the rate behind its price; there is nothing to
// book, add or change here. The search is read through the search service with the agencyId of
// the stored search itself (searchForAdmin), after requireAdmin.
export default async function AdminSearchPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  await requireAdmin();
  const { id } = await params;
  const query = await searchParams;
  const now = new Date();
  const owner = await searchForAdmin(id);
  if (!owner) notFound();
  const summary = await searchSummary(owner.agencyId, id, now);
  if (!summary) notFound();
  const options = parseListOptions(query);
  const result = await listResults(owner.agencyId, id, options, now, { withSupplier: true });
  if (!result) notFound();
  const skip = Number(options.cursor ?? 0);
  const previous = skip > 0 ? Math.max(0, skip - PAGE_SIZE) : null;
  const base = `/admin/searches/${encodeURIComponent(id)}`;
  const pageHref = (cursor: number | string | null) => (cursor && String(cursor) !== "0" ? `${base}?cursor=${encodeURIComponent(String(cursor))}` : base);
  const stay = stayText(summary);

  return (
    <main className="mx-auto flex w-[min(1100px,calc(100%-40px))] flex-1 flex-col gap-4 py-8">
      <Link href="/admin/searches" className={link}>
        ← All searches
      </Link>
      <header>
        <h1 className={pageTitle}>{summary.destinationLabel || "Search"}</h1>
        <p className="mt-1 text-[13px] text-[#3a3e48]">
          {shortDate(summary.checkin)} to {shortDate(summary.checkout)} · {stay}
        </p>
        <p className="text-[13px] text-muted">
          Searched by {owner.agentEmail} at {owner.agencyName}. You see it as the agent does, plus the supplier of each rate. You can look, not book.
        </p>
      </header>
      {summary.expired ? (
        <p role="status" className={alertInfo}>
          This search expired (a search is kept for 30 minutes). When the agent searches again, open the new search from the list.
        </p>
      ) : result.hotels.length === 0 ? (
        <p className={emptyState}>This search found no hotel with rooms for these dates.</p>
      ) : (
        <section aria-label="Hotels" className="flex flex-col gap-4">
          {result.hotels.map((hotel) => (
            <ResultCard
              key={hotel.propertyId}
              hotel={hotel}
              href={`${base}/hotels/${encodeURIComponent(hotel.propertyId)}`}
              stay={stay}
              now={now}
              supplierName={hotel.best ? supplierLabel(hotel.best.supplier) : null}
            />
          ))}
          <nav aria-label="Result pages" className="flex flex-wrap items-center justify-between gap-3">
            {previous !== null ? (
              <Link href={pageHref(previous)} className={btnSecondary}>
                ← Previous
              </Link>
            ) : (
              <span />
            )}
            <span className="text-[13px] text-muted">
              {skip + 1}-{skip + result.hotels.length} of {result.total}
            </span>
            {result.nextCursor ? (
              <Link href={pageHref(result.nextCursor)} className={btnSecondary}>
                Next →
              </Link>
            ) : (
              <span />
            )}
          </nav>
        </section>
      )}
    </main>
  );
}
