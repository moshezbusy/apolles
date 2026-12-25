import type { Metadata } from "next";
import Link from "next/link";
import { ApplyWithoutScript, AutoFiltersForm } from "@/components/AutoFiltersForm";
import { DateField } from "@/components/date-picker/DateField";
import { FiltersIcon } from "@/components/FiltersIcon";
import { btnPrimary, btnSecondary, card, cell, emptyState, input, label, link, pageTitle, table, tableWrap, tbody, td, th, thead, tr } from "@/components/ui";
import { formatUsd } from "@/lib/money";
import { bookingSale } from "@/server/booking/selling";
import { freeCancelText } from "@/server/booking/free-cancel";
import { requireAgent } from "@/server/auth/guards";
import { BOOKING_TABS, listBookings, readBookingFilters, type BookingFilters, type BookingTab } from "@/server/booking/list";
import { shortDate } from "../search/parts";
import { BookingStatusPill } from "./status-pill";

export const metadata: Metadata = { title: "Bookings | Apolles", robots: { index: false, follow: false } };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const TAB_LABEL: Record<BookingTab, string> = {
  all: "All",
  upcoming: "Upcoming",
  in_stay: "In stay",
  completed: "Completed",
  pending: "Pending",
  failed: "Not confirmed",
  cancelled: "Cancelled",
  not_finished: "Not finished",
};

// Owner decision 2026-12-08 (calmer design): five tabs. The other statuses stay one click away,
// as a filter under the tabs, so nothing is lost.
const MAIN_TABS: BookingTab[] = ["all", "upcoming", "in_stay", "pending", "cancelled"];
const MORE_TABS: BookingTab[] = BOOKING_TABS.filter((t) => !MAIN_TABS.includes(t));

// A cell's second line: on a phone always (no hover there); from md up only drawn when the row
// is hovered or has the keyboard focus, so each cell reads as one line (owner decision
// 2026-12-08). sr-only, not display:none: screen readers still read it.
const second = "md:sr-only md:group-hover:not-sr-only md:group-focus-within:not-sr-only";

const PAGE_SIZE = 20;
const MAX_SHOWN = 200;

const DAY = 86_400_000;
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
}

// "2 nights · Check-in in 34 days" / "In stay" / "Checked out" (screen 13).
function stayLine(r: { checkin: string; checkout: string; status: string }, today: string): string {
  const nights = daysBetween(r.checkin, r.checkout);
  const n = `${nights} ${nights === 1 ? "night" : "nights"}`;
  if (r.status !== "CONFIRMED") return n;
  if (r.checkin > today) {
    const d = daysBetween(today, r.checkin);
    return `${n} · Check-in ${d === 1 ? "tomorrow" : `in ${d} days`}`;
  }
  return r.checkout > today ? `${n} · In stay` : `${n} · Checked out`;
}

function one(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

// Screen 13: the agency's bookings, with five status tabs (the other statuses as "Also:" links), search, booked and check-in date filters,
// a count, "Load more" (the next rows are added below the ones already shown) and a CSV export.
export default async function BookingsPage({ searchParams }: { searchParams: SearchParams }) {
  const { agencyId } = await requireAgent();
  const q = await searchParams;
  const rawTab = one(q.tab);
  const tab: BookingTab = BOOKING_TABS.includes(rawTab as BookingTab) ? (rawTab as BookingTab) : "all";
  const search = one(q.q)?.slice(0, 100) ?? "";
  const filters: BookingFilters = readBookingFilters((key) => one(q[key]));
  const shownParam = Number(one(q.shown));
  const shown = Number.isInteger(shownParam) ? Math.min(Math.max(PAGE_SIZE, shownParam), MAX_SHOWN) : PAGE_SIZE;
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const page = await listBookings(agencyId, { tab, ...(search ? { q: search } : {}), ...filters, take: shown });
  const filtered = Boolean(search || filters.bookedFrom || filters.bookedTo || filters.checkinFrom || filters.checkinTo || filters.unpriced || filters.freeCancel);
  // "Clear filters" also clears the sort; the empty list blames only the filters.
  const clearable = filtered || Boolean(filters.sort);
  // How many of the folded filters are on, shown on the "Filters" button.
  const activeFilters = [filters.bookedFrom, filters.bookedTo, filters.checkinFrom, filters.checkinTo, filters.freeCancel].filter(Boolean).length;
  // Links keep the tab, the search and the filters. Built as plain strings (no object inside a template).
  const hrefFor = (path: string, values: { tab: string; shown?: number }) => {
    const p = new URLSearchParams();
    p.set("tab", values.tab);
    if (search) p.set("q", search);
    for (const key of ["bookedFrom", "bookedTo", "checkinFrom", "checkinTo"] as const) {
      const value = filters[key];
      if (value) p.set(key, value);
    }
    if (filters.unpriced) p.set("unpriced", "1");
    if (filters.freeCancel) p.set("freeCancel", filters.freeCancel);
    if (filters.sort) p.set("sort", filters.sort);
    if (values.shown) p.set("shown", String(values.shown));
    return path + "?" + p.toString();
  };
  const drafts = tab === "not_finished";
  const noun = page.total === 1 ? "booking" : "bookings";

  return (
    <main className="mx-auto w-[min(1260px,calc(100%-40px))] py-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className={pageTitle}>Bookings</h1>
        <div className="flex flex-wrap gap-2">
          <a href={hrefFor("/bookings/export", { tab })} className={btnSecondary}>
            Export CSV
          </a>
          <Link href="/search" className={btnPrimary}>
            + New booking
          </Link>
        </div>
      </div>
      <nav aria-label="Booking status" className="mt-5 flex flex-wrap gap-2">
        {MAIN_TABS.map((t) => (
          <Link
            key={t}
            href={hrefFor("/bookings", { tab: t })}
            aria-current={t === tab ? "page" : undefined}
            className={`rounded-full px-3.5 py-1.5 text-[13px] font-semibold ${t === tab ? "bg-brand text-paper" : "bg-white text-[#4a4f5c] hover:text-brand"}`}
          >
            {TAB_LABEL[t]}
          </Link>
        ))}
      </nav>
      <nav aria-label="More statuses" className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
        <span>Also:</span>
        {MORE_TABS.map((t) => (
          <Link
            key={t}
            href={hrefFor("/bookings", { tab: t })}
            aria-current={t === tab ? "page" : undefined}
            className={`font-semibold hover:text-brand hover:underline ${t === tab ? "text-brand underline" : "text-[#4a4f5c]"}`}
          >
            {TAB_LABEL[t]}
          </Link>
        ))}
      </nav>
      {/* UX review 2026-12-12, item 3: one search that applies as the agent types, and the date
          and free-cancellation filters folded into "Filters" (with how many are on), so the list
          starts near the top, on a phone too. The tabs stay as they are. */}
      <AutoFiltersForm action="/bookings" className="mt-4 flex flex-wrap items-start gap-2">
        <input type="hidden" name="tab" value={tab} />
        {filters.unpriced ? <input type="hidden" name="unpriced" value="1" /> : null}
        <input type="search" name="q" aria-label="Search bookings" defaultValue={search} maxLength={100} placeholder="Reference, guest or hotel" className={`${input} min-w-0 flex-1 basis-60 sm:max-w-md`} />
        <details className="relative">
          <summary className={`${btnSecondary} cursor-pointer list-none gap-2 [&::-webkit-details-marker]:hidden`}>
            <FiltersIcon />
            Filters
            {activeFilters > 0 ? <span className="rounded-full bg-brand px-1.5 text-[11px] font-bold leading-5 text-paper">{activeFilters}</span> : null}
          </summary>
          <fieldset className={`${card} absolute right-0 top-full z-20 mt-2 grid w-[min(560px,calc(100vw-40px))] sm:left-0 sm:right-auto gap-3 p-4 sm:grid-cols-2`}>
            <legend className="sr-only">Filter by date and free cancellation</legend>
            <DateField name="bookedFrom" label="Booked from" defaultValue={filters.bookedFrom ?? ""} submitOnPick />
            <DateField name="bookedTo" label="Booked to" defaultValue={filters.bookedTo ?? ""} submitOnPick />
            <DateField name="checkinFrom" label="Check-in from" defaultValue={filters.checkinFrom ?? ""} submitOnPick />
            <DateField name="checkinTo" label="Check-in to" defaultValue={filters.checkinTo ?? ""} submitOnPick />
            {/* Owner decision 2026-12-08: free cancellation ending soon, and the nearest deadline first. */}
            <label className={label}>
              Free cancellation
              <select name="freeCancel" defaultValue={filters.freeCancel ?? ""} className={input}>
                <option value="">Any</option>
                <option value="48h">Ends in 48 hours</option>
                <option value="7d">Ends in 7 days</option>
              </select>
            </label>
          </fieldset>
        </details>
        <label className="flex items-center gap-2 text-[13px] font-semibold text-[#3a3e48]">
          <span>Sort</span>
          <select name="sort" defaultValue={filters.sort ?? ""} aria-label="Sort by" className={`${input} w-auto`}>
            <option value="">Newest booked</option>
            <option value="cancel_deadline">Cancellation deadline, nearest first</option>
          </select>
        </label>
        <ApplyWithoutScript className={btnSecondary}>Apply</ApplyWithoutScript>
        {clearable ? (
          <Link href={`/bookings?tab=${tab}`} className={`${link} self-center`}>
            Clear filters
          </Link>
        ) : null}
      </AutoFiltersForm>
      {filters.unpriced ? <p className="mt-3 text-[13px] font-semibold text-[#3a3e48]">Showing bookings without a selling price.</p> : null}
      <p className="mt-4 text-[13px] text-muted">
        {page.total} {drafts ? `${noun} not finished` : noun}
      </p>
      {drafts && page.rows.length > 0 ? (
        <p className="mt-1 text-[13px] text-muted">Guest details were entered but the booking was not made. Open one to check the price again and book. Unfinished bookings are removed after 7 days.</p>
      ) : null}

      {page.rows.length === 0 ? (
        <p className={`${emptyState} mt-3`}>{filtered ? "No bookings match these filters." : drafts ? "No unfinished bookings." : "No bookings here yet."}</p>
      ) : (
        <div className={`${tableWrap} mt-3`}>
          <table className={table}>
            <thead className={thead}>
              <tr>
                <th className={th}>Reference</th>
                <th className={th}>Hotel</th>
                <th className={th}>Lead guest</th>
                <th className={th}>Stay</th>
                <th className={th}>Total</th>
                <th className={th}>Status</th>
              </tr>
            </thead>
            <tbody className={tbody}>
              {page.rows.map((r) => {
                const free = r.status === "CONFIRMED" && r.checkin > today ? freeCancelText(r, now) : null;
                const sale = bookingSale(r);
                const href = r.status === "DRAFT" ? `/book/${r.id}` : `/bookings/${r.id}`;
                return (
                  <tr key={r.id} className={`${tr} group`}>
                    <td data-label="Reference" className={`${cell} font-mono`}>
                      <Link href={href} className={link}>
                        {r.reference}
                      </Link>
                      <span className={`block font-sans text-xs text-muted ${second}`}>
                        {r.status === "DRAFT" ? "Started" : "Booked"} {shortDate(r.createdAt.toISOString().slice(0, 10))}
                      </span>
                    </td>
                    <td data-label="Hotel" className={td}>
                      {r.hotelName}
                      <span className={`block text-xs text-muted ${second}`}>
                        {r.hotelCity}
                        {r.roomCount > 1 ? <span className="font-semibold text-[#3a3e48]">{` · ${r.roomCount} rooms`}</span> : null}
                      </span>
                    </td>
                    <td data-label="Lead guest" className={td}>
                      {r.leadGivenName} {r.leadFamilyName}
                    </td>
                    <td data-label="Stay" className={td}>
                      {shortDate(r.checkin)} to {shortDate(r.checkout)}
                      <span className={`block text-xs text-muted ${second}`}>
                        {stayLine(r, today)}
                        {free ? <span className="block font-semibold text-[#2f7d4a]">{free}</span> : null}
                      </span>
                    </td>
                    <td data-label="Total" className={`${td} tabular-nums`}>
                      {formatUsd(r.chargedMinor ?? r.totalMinor + r.serviceChargeMinor)}
                      {sale.priced && sale.saleMinor > 0 ? <span className={`block text-xs text-muted ${second}`}>Paid · profit {formatUsd(sale.profitMinor)}</span> : null}
                    </td>
                    <td data-label="Status" className={td}>
                      <BookingStatusPill status={r.status} />
                      {r.status === "DRAFT" ? (
                        <Link href={href} className={`${link} mt-1 block text-xs`}>
                          Finish booking
                        </Link>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {page.nextCursor && shown < MAX_SHOWN ? (
        <p className="mt-4">
          <Link href={hrefFor("/bookings", { tab, shown: shown + PAGE_SIZE })} scroll={false} className={btnSecondary}>
            Load more
          </Link>
        </p>
      ) : page.nextCursor ? (
        <p className="mt-4 text-[13px] text-muted">Showing the first {MAX_SHOWN}. Narrow the list with the filters or the search box to see older bookings.</p>
      ) : null}
    </main>
  );
}
