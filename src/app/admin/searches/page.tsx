import type { Metadata } from "next";
import Link from "next/link";
import { btnSecondary, cell, emptyState, link, pageTitle, table, tableWrap, tbody, td, th, thead, tr } from "@/components/ui";
import { guestsText } from "@/app/(agent)/search/parts";
import { listLiveSearches } from "@/server/admin/searches";
import { requireAdmin } from "@/server/auth/guards";

export const metadata: Metadata = { title: "Searches · Admin · Apolles", robots: { index: false, follow: false } };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

// Admin: the searches agents ran in the last 30 minutes (a search is kept that long), newest
// first. Opening one shows it as the agent sees it, read only, with the supplier of each rate
// (owner decision 2026-12-01). An admin cannot search or book.
export default async function AdminSearchesPage({ searchParams }: { searchParams: SearchParams }) {
  await requireAdmin();
  const q = await searchParams;
  const cursor = (Array.isArray(q.cursor) ? q.cursor[0] : q.cursor)?.slice(0, 64);
  const page = await listLiveSearches(cursor ? { cursor } : {});
  return (
    <main className="mx-auto w-[min(1260px,calc(100%-40px))] flex-1 py-8">
      <h1 className={pageTitle}>Searches</h1>
      <p className="mt-1 text-sm text-muted">Searches agents ran in the last 30 minutes. Open one to see which supplier each rate is from. You can look, not book.</p>
      {page.rows.length === 0 ? (
        <p className={`${emptyState} mt-5`}>No agent has searched in the last 30 minutes.</p>
      ) : (
        <div className={`${tableWrap} mt-5`}>
          <table className={table}>
            <caption className="sr-only">Searches of the last 30 minutes</caption>
            <thead className={thead}>
              <tr>
                <th className={th}>Destination or hotel</th>
                <th className={th}>Agency</th>
                <th className={th}>Agent</th>
                <th className={th}>Stay</th>
                <th className={th}>Guests</th>
                <th className={th}>Searched (UTC)</th>
              </tr>
            </thead>
            <tbody className={tbody}>
              {page.rows.map((r) => (
                <tr key={r.id} className={tr}>
                  <td data-label="Destination or hotel" className={cell}>
                    <Link href={`/admin/searches/${encodeURIComponent(r.id)}`} className={link}>
                      {r.destination || "Open search"}
                    </Link>
                  </td>
                  <td data-label="Agency" className={td}>{r.agencyName}</td>
                  <td data-label="Agent" className={td}>{r.agentEmail}</td>
                  <td data-label="Stay" className={td}>
                    {r.checkin} to {r.checkout}
                  </td>
                  <td data-label="Guests" className={td}>
                    {r.rooms > 1 ? `${r.rooms} rooms, ` : ""}
                    {guestsText(r.adults, r.children, ", ")}
                  </td>
                  <td data-label="Searched (UTC)" className={`${td} text-xs`}>{r.createdAt.toISOString().slice(0, 16).replace("T", " ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {page.nextCursor ? (
        <p className="mt-4">
          <Link href={`/admin/searches?cursor=${encodeURIComponent(page.nextCursor)}`} className={btnSecondary}>
            Load more
          </Link>
        </p>
      ) : null}
    </main>
  );
}
