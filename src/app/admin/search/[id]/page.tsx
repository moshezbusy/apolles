import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { stayText } from "@/app/(agent)/search/parts";
import { ResultCard } from "@/app/(agent)/search/result-card";
import { alertError, btnSecondary, card, emptyState, link, pageTitle, sectionTitle, table, tableWrap, tbody, td, th, thead, tr } from "@/components/ui";
import { nightsBetween } from "@/components/date-picker/calendar";
import { countryName } from "@/lib/countries";
import { OUTCOME_LABEL, getAdminSearch, listAdminSearchHotels } from "@/server/admin/own-search";
import { requireAdmin } from "@/server/auth/guards";
import { serviceChargeSettings } from "@/server/service-charge";
import { supplierLabel } from "@/server/supplier/label";
import { AdminHotelStrip, ChargePicker, adminHotelCard } from "../admin-strip";
import { MAIN_FAILED, chargeChoices, mainFailed, outcomePill, pickCharge } from "../parts";

export const metadata: Metadata = { title: "Search result · Admin · Apolles", robots: { index: false, follow: false } };

type Params = Promise<{ id: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

// One admin search (owner decision 2026-12-14): how each supplier answered (time, outcome, hotels
// and rates, and a link to its calls in the supplier log), then the hotels as the agents' cards
// show them (2026-12-25), with each supplier's cheapest price and who wins under each card.
export default async function AdminSearchResultPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  await requireAdmin();
  const { id } = await params;
  const search = await getAdminSearch(id);
  if (!search) notFound();
  const q = await searchParams;
  const pageParam = Number(Array.isArray(q.page) ? q.page[0] : q.page);
  const list = await listAdminSearchHotels(search.id, Number.isInteger(pageParam) ? pageParam : 1);
  const suppliers = search.suppliers.map((s) => s.supplier);
  const names = Object.fromEntries(suppliers.map((supplier) => [supplier, supplierLabel(supplier)]));
  const base = `/admin/search/${encodeURIComponent(search.id)}`;
  const s = search.query;
  const choices = chargeChoices(await serviceChargeSettings());
  const charge = pickCharge(choices, q.agency);
  const agencyQuery = charge.id === "default" ? "" : `?agency=${encodeURIComponent(charge.id)}`;
  const stay = stayText({ nights: nightsBetween(s.checkin, s.checkout) ?? 1, rooms: [{ adults: s.adults, childAges: s.childAges }] });
  const now = search.createdAt; // cancellation terms as on the day of the search, as agents saw them
  return (
    <main className="mx-auto w-[min(1260px,calc(100%-40px))] flex-1 py-8">
      <Link href="/admin/search" className={link}>
        ← Search
      </Link>
      <h1 className={`${pageTitle} mt-2`}>{s.place}</h1>
      <p className="mt-1 text-sm text-muted">
        {s.checkin} → {s.checkout} · {s.adults} adults{s.childAges.length ? `, children aged ${s.childAges.join(", ")}` : ""} · sold in {countryName(s.countryCode)}, guests from{" "}
        {countryName(s.nationality)} · {search.createdAt.toISOString().slice(0, 16).replace("T", " ")} UTC by {search.adminEmail}
      </p>

      <h2 className={`${sectionTitle} mt-6`}>Suppliers</h2>
      <div className={`${tableWrap} mt-3`}>
        <table className={table}>
          <thead className={thead}>
            <tr>
              <th className={th}>Supplier</th>
              <th className={th}>Answer</th>
              <th className={`${th} text-right`}>Time</th>
              <th className={`${th} text-right`}>Hotels</th>
              <th className={`${th} text-right`}>Rooms (rates)</th>
              <th className={th}>Supplier log</th>
            </tr>
          </thead>
          <tbody className={tbody}>
            {search.suppliers.map((stat) => (
              <tr key={stat.supplier} className={tr}>
                <td data-label="Supplier" className={`${td} font-semibold`}>{supplierLabel(stat.supplier)}</td>
                <td data-label="Answer" className={td}>
                  <span className={outcomePill(stat.outcome)}>{OUTCOME_LABEL[stat.outcome]}</span>
                  {stat.detail ? <span className="ml-2 font-mono text-xs text-muted">{stat.detail}</span> : null}
                </td>
                <td data-label="Time" className={`${td} text-right tabular-nums`}>{stat.outcome === "not_asked" ? "—" : `${stat.durationMs.toLocaleString("en-US")} ms`}</td>
                <td data-label="Hotels" className={`${td} text-right tabular-nums`}>{stat.hotels}</td>
                <td data-label="Rooms (rates)" className={`${td} text-right tabular-nums`}>{stat.rooms}</td>
                <td data-label="Supplier log" className={td}>
                  <Link href={`/admin/supplier-log?search=${encodeURIComponent(search.id)}&supplier=${stat.supplier}`} className={link}>
                    Calls ({stat.calls ?? 0})
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {mainFailed(search.suppliers) ? <p className={`${alertError} mt-4`}>{MAIN_FAILED}</p> : null}

      <div className="mt-8 flex flex-wrap items-end justify-between gap-3">
        <h2 className={sectionTitle}>Hotels ({search.hotelCount})</h2>
        <ChargePicker choices={choices} current={charge.id} keep={list.page > 1 ? { page: String(list.page) } : {}} />
      </div>
      <p className="mt-1 text-xs text-muted">Each hotel as agents see it, with what only an admin sees under it. Nothing here can be booked.</p>
      {list.hotels.length === 0 ? (
        <p className={`${emptyState} mt-3`}>No supplier had rooms for this search.</p>
      ) : (
        <div className="mt-3 flex flex-col gap-4">
          {list.hotels.map((h) => {
            const href = `${base}/hotels/${encodeURIComponent(h.propertyId)}${agencyQuery}`;
            const card = adminHotelCard(h, charge.rule);
            return (
              <div key={h.propertyId} className="flex flex-col gap-2">
                {card ? (
                  <ResultCard hotel={card} href={href} stay={stay} now={now}>
                    <Link href={href} className={btnSecondary}>
                      See rooms
                    </Link>
                  </ResultCard>
                ) : (
                  <p className={emptyState}>
                    {h.name}: its stored rates could not be read.
                  </p>
                )}
                <AdminHotelStrip hotel={h} suppliers={suppliers} names={names} />
              </div>
            );
          })}
        </div>
      )}
      {list.pages > 1 ? (
        <nav aria-label="Pages" className={`${card} mt-4 flex flex-wrap items-center gap-2 p-3 text-sm`}>
          {Array.from({ length: list.pages }, (_, i) => i + 1).map((n) =>
            n === list.page ? (
              <span key={n} aria-current="page" className="px-2 font-bold">
                {n}
              </span>
            ) : (
              <Link key={n} href={`${base}?page=${n}${charge.id === "default" ? "" : `&agency=${encodeURIComponent(charge.id)}`}`} className={btnSecondary}>
                {n}
              </Link>
            ),
          )}
        </nav>
      ) : null}
    </main>
  );
}
