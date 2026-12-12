import type { Metadata } from "next";
import Link from "next/link";
import { alertInfo, card, link } from "@/components/ui";
import { formatDmy } from "@/components/date-picker/calendar";
import { requireAgent } from "@/server/auth/guards";
import { destinationById } from "@/server/search/destinations";
import { getQuote, listQuotes, quoteCode } from "@/server/quotes/quotes";
import { recentSearches, uniqueRecent } from "@/server/search/recent";
import { forAgency } from "@/server/scope";
import { multiRoomAllowed } from "@/server/supplier";
import { countryName, countryOptions } from "@/lib/countries";
import { clearRecentAction, startSearchAction } from "./actions";
import { SearchForm } from "./search-form";
import { defaultSearchValues, searchDateRange } from "./dates";
import { guestsText } from "./parts";
import { quoteParam } from "./quote-param";

export const metadata: Metadata = { title: "Search | Apolles" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function one(v: string | string[] | undefined): string {
  return ((Array.isArray(v) ? v[0] : v) ?? "").slice(0, 100);
}

// Screen 07: hotel search. Opened from a quote ("+ Add hotel", plan 5b), it is filled with that
// destination, its dates and the quote's guests (one room: quotes are for one room), and the
// results offer "Add to quote" for it.
export default async function SearchPage({ searchParams }: { searchParams: SearchParams }) {
  const { agencyId, userId } = await requireAgent();
  const now = new Date();
  const { minDate, maxDate } = searchDateRange(now);
  const params = await searchParams;
  // The guests' nationality starts as the agency's country (owner decision 2026-12-03).
  const agencyCountry = (await forAgency(agencyId).agency.country()) ?? "";
  const values = defaultSearchValues(now, agencyCountry);

  const quoteId = quoteParam(params.quote);
  const quote = quoteId ? await getQuote(agencyId, quoteId) : null;
  const stay = quote?.stays.find((s) => s.id === one(params.stay));
  if (quote) {
    values.rooms = [{ adults: String(quote.adults), childAges: quote.childAges.map(String) }];
  }
  const [recent, selected] = await Promise.all([recentSearches({ agencyId, userId }), quote ? null : listQuotes(agencyId, { tab: "selected" })]);
  // "Search again" (?again=<id>): the agent's own recent search. Dates already past cannot be
  // searched: the form starts with new default dates, and says so instead of swapping them quietly.
  const again = recent.find((r) => r.id === one(params.again));
  // Listed once each as the agent reads them (UX review 2026-12-12, item 5).
  const listed = uniqueRecent(recent, agencyCountry);
  const waiting = selected ? selected.quotes : [];
  let datesPassed = false;
  if (again && !quote) {
    values.destinationId = again.destinationId;
    values.destinationLabel = again.destinationName;
    values.propertyId = again.propertyId ?? "";
    values.rooms = again.rooms.map((r) => ({ adults: String(r.adults), childAges: r.childAges.map(String) }));
    values.nationality = again.nationality ?? agencyCountry;
    if (again.checkin >= minDate) {
      values.checkin = again.checkin;
      values.checkout = again.checkout;
    } else {
      datesPassed = true;
    }
  }
  if (stay) {
    const destination = await destinationById(stay.destinationId);
    if (destination) {
      values.destinationId = destination.id;
      values.destinationLabel = destination.label;
    }
    if (stay.checkin >= minDate) {
      values.checkin = stay.checkin;
      values.checkout = stay.checkout;
    }
  }

  return (
    <main>
      {/* Owner decision 2026-12-11 (black and neon green): the title and the search box sit on a
          near-black band; the cards below overlap its lower edge. Owner decision 2026-12-08 still
          holds: no explanation under the title, the search box comes first. */}
      <section className={`bg-night pt-10 sm:pt-14 ${quote ? "pb-10" : "pb-[88px]"}`}>
        <div className="mx-auto w-[min(1260px,calc(100%-40px))]">
          <h1 className="text-[32px] font-bold leading-[1.1] tracking-[-1px] text-white sm:text-[44px]">Hotel search</h1>
          {quote ? (
            <p className={`${alertInfo} mt-4`}>
              Adding hotels to {quoteCode(quote.number)} {quote.title ? `· ${quote.title}` : ""}. Choose a room, then &quot;Add to quote&quot;.
            </p>
          ) : null}
          {datesPassed ? (
            <p role="status" className={`${alertInfo} mt-4`}>
              Those dates have passed. Pick new dates.
            </p>
          ) : null}
          <section className="mt-6 rounded-2xl bg-paper p-4 sm:p-5">
            <SearchForm
              key={again?.id ?? "new"}
              action={startSearchAction}
              values={values}
              minDate={minDate}
              maxDate={maxDate}
              quoteId={quote?.id ?? null}
              multiRoomAllowed={multiRoomAllowed()}
              countries={countryOptions()}
            />
          </section>
        </div>
      </section>
      {!quote ? (
      <div className="relative mx-auto -mt-10 w-[min(1260px,calc(100%-40px))] pb-14">
        {/* UX review 2026-12-12, item 5: with nothing waiting, "Needs attention" is one thin line
            and the recent searches take the full width, one compact row each. */}
        {waiting.length === 0 ? (
          // A white line like the cards (owner's note 2026-12-12): a black one sat on the black
          // band behind it and could not be seen.
          <p className="mb-4 flex items-center gap-2 rounded-xl border border-line bg-white px-4 py-2.5 text-[13px] text-muted shadow-[0_14px_36px_rgba(12,13,14,0.08)]">
            <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-ok" />
            <span>
              <strong className="font-bold text-ink">Needs attention</strong> · Nothing waiting for you.
            </span>
          </p>
        ) : null}
        <div className={waiting.length > 0 ? "grid gap-6 lg:grid-cols-[2fr_1fr]" : ""}>
          <section aria-labelledby="recent-title" className={`${card} p-5`}>
            <div className="flex items-baseline justify-between gap-2">
              <h2 id="recent-title" className="text-base font-bold text-ink">
                Recent searches
              </h2>
              {listed.length > 0 ? (
                <form action={clearRecentAction}>
                  <button type="submit" className="text-xs font-semibold text-muted hover:text-ink">
                    Clear all
                  </button>
                </form>
              ) : null}
            </div>
            {listed.length === 0 ? (
              <p className="mt-2 text-sm text-muted">Your searches will show here.</p>
            ) : (
              <ul className="mt-2 flex flex-col divide-y divide-line">
                {listed.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2.5 text-[13px]">
                    <span>
                      <strong className="text-ink">{r.destinationName}</strong>
                      <span className="text-muted">
                        {" · "}
                        {formatDmy(r.checkin)} to {formatDmy(r.checkout)} · {`${r.rooms.length > 1 ? `${r.rooms.length} rooms · ` : ""}${guestsText(r.adults, r.childAges.length, " · ")}`}
                        {r.nationality && r.nationality !== agencyCountry ? ` · Guests from ${countryName(r.nationality)}` : null}
                      </span>
                    </span>
                    <Link href={`/search?again=${r.id}`} className={link}>
                      Search again
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {waiting.length > 0 ? (
          <section aria-labelledby="attention-title" className="rounded-2xl border border-night-line bg-night p-5 text-white">
            <h2 id="attention-title" className="text-base font-bold text-white">
              Needs attention
            </h2>
              <ul className="mt-3 flex flex-col gap-2">
                {waiting.slice(0, 5).map((q) => (
                  <li key={q.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-night-line p-3 text-[13px]">
                    <span>
                      <strong className="block text-white">Client selected an option</strong>
                      <span className="text-night-muted">
                        {quoteCode(q.number)} {q.title ? `· ${q.title}` : ""} {q.client ? `· ${q.client.firstName} ${q.client.lastName}` : ""}
                      </span>
                    </span>
                    <Link href={`/quotes/${q.id}#selections`} className="text-sm font-semibold text-accent hover:underline">
                      Open quote
                    </Link>
                  </li>
                ))}
              </ul>
          </section>
          ) : null}
        </div>
      </div>
      ) : null}
    </main>
  );
}
