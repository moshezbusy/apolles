import type { Metadata } from "next";
import Link from "next/link";
import { btnSecondary, cell, emptyState, link, pageTitle, sectionTitle, table, tableWrap, tbody, td, th, thead, tr } from "@/components/ui";
import { countryName, countryOptions } from "@/lib/countries";
import { ADMIN_SEARCH_DAYS, OUTCOME_LABEL, listAdminSearches } from "@/server/admin/own-search";
import { requireAdmin } from "@/server/auth/guards";
import { supplierLabel } from "@/server/supplier/label";
import { outcomePill } from "./parts";
import { AdminSearchForm } from "./search-form";

export const metadata: Metadata = { title: "Search · Admin · Apolles", robots: { index: false, follow: false } };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const DAY_MS = 86_400_000;
const day = (d: Date) => d.toISOString().slice(0, 10);

// Admin: the admin's own search (owner decision 2026-12-14, docs/plans/2026-12-14-admin-own-search.md):
// every supplier asked on its own, their prices side by side. Below the form, every admin's
// searches, newest first, kept 90 days.
export default async function AdminSearchPage({ searchParams }: { searchParams: SearchParams }) {
  await requireAdmin();
  const q = await searchParams;
  const cursorParam = Array.isArray(q.cursor) ? q.cursor[0] : q.cursor;
  const history = await listAdminSearches(cursorParam ? { cursor: cursorParam } : {});
  const now = new Date();
  const defaults = {
    destinationId: "",
    propertyId: "",
    destinationLabel: "",
    checkin: day(new Date(now.getTime() + 30 * DAY_MS)),
    checkout: day(new Date(now.getTime() + 32 * DAY_MS)),
    adults: "2",
    childAges: "",
    countryCode: "IL",
    nationality: "IL",
  };
  return (
    <main className="mx-auto w-[min(1260px,calc(100%-40px))] flex-1 py-8">
      <h1 className={pageTitle}>Search</h1>
      <p className="mt-1 text-sm text-muted">Ask every supplier at once and see their prices side by side, with who wins and how each one answered. Agents see none of this.</p>
      <AdminSearchForm defaults={defaults} countries={countryOptions()} />

      <h2 className={`${sectionTitle} mt-8`}>Earlier searches</h2>
      <p className="mt-1 text-sm text-muted">Every admin&apos;s searches, kept {ADMIN_SEARCH_DAYS} days.</p>
      {history.rows.length === 0 ? (
        <p className={`${emptyState} mt-3`}>No admin searches yet.</p>
      ) : (
        <div className={`${tableWrap} mt-3`}>
          <table className={table}>
            <thead className={thead}>
              <tr>
                <th className={th}>When (UTC)</th>
                <th className={th}>Where</th>
                <th className={th}>Dates</th>
                <th className={th}>Guests</th>
                <th className={th}>Countries</th>
                <th className={th}>Suppliers</th>
                <th className={th}>By</th>
              </tr>
            </thead>
            <tbody className={tbody}>
              {history.rows.map((r) => (
                <tr key={r.id} className={tr}>
                  <td data-label="When (UTC)" className={`${cell} text-xs`}>
                    <Link href={`/admin/search/${encodeURIComponent(r.id)}`} className={link}>
                      {r.createdAt.toISOString().slice(0, 16).replace("T", " ")}
                    </Link>
                  </td>
                  <td data-label="Where" className={td}>
                    {r.place}
                    <span className="block text-xs text-muted">{r.hotelCount} hotels priced</span>
                  </td>
                  <td data-label="Dates" className={`${td} text-xs`}>
                    {r.checkin} → {r.checkout}
                  </td>
                  <td data-label="Guests" className={`${td} text-xs`}>
                    {r.adults} adults{r.children ? `, ${r.children} children` : ""}
                  </td>
                  <td data-label="Countries" className={`${td} text-xs`}>
                    Sold in {countryName(r.countryCode)}, guests from {countryName(r.nationality)}
                  </td>
                  <td data-label="Suppliers" className={td}>
                    <span className="flex flex-wrap gap-1.5">
                      {r.suppliers.map((s) => (
                        <span key={s.supplier} className={outcomePill(s.outcome)}>
                          {supplierLabel(s.supplier)}: {OUTCOME_LABEL[s.outcome]}
                        </span>
                      ))}
                    </span>
                  </td>
                  <td data-label="By" className={`${td} text-xs`}>{r.adminEmail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {history.nextCursor ? (
        <p className="mt-4">
          <Link href={`/admin/search?cursor=${encodeURIComponent(history.nextCursor)}`} className={btnSecondary}>
            Older searches
          </Link>
        </p>
      ) : null}
    </main>
  );
}
