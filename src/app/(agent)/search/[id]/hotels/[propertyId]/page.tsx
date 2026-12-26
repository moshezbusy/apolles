import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { alertError, alertInfo, btnPrimary, btnSecondary, card, inputUnsized, link, sectionTitle } from "@/components/ui";
import { freeCancellation } from "@/lib/cancellation";
import { requireAgent } from "@/server/auth/guards";
import { SearchRateLimited } from "@/server/search/errors";
import { getHotelOffers, offerRef, searchSummary } from "@/server/search/search";
import type { Offer } from "@/server/supplier/types";
import { HotelPhoto, Stars, shortDate, stayText } from "../../../parts";
import { RoomsTable, groupByRoomType } from "../../../rooms-table";
import { Policies, SupplierText } from "../../../../_components/hotel-info";
import { SubmitButton } from "../../../../_components/submit-button";
import { addToQuoteAction } from "../../../../quotes/actions";
import { AddToQuote } from "../../../../quotes/add-to-quote";
import { QUOTES_ONE_ROOM, openQuotes } from "@/server/quotes/quotes";
import { searchAgainAction } from "../../../actions";
import { keptParams, resultsHref } from "../../../kept-params";
import { quoteParam } from "../../../quote-param";

type QuoteChoice = { id: string; label: string };

export const metadata: Metadata = { title: "Hotel | Apolles", robots: { index: false, follow: false } };

type Params = Promise<{ id: string; propertyId: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

// The buttons of one rate: one primary "Book" (owner decision 2026-12-08) opens guest details (screen 10) with the rate and the
// chosen bed type only; the price and the price-check token stay on the server. A rate with more
// than one bed type has the choice next to its buttons (the room's bed options are named once, in
// the room's header). "Add to quote" is a small text link with a menu (owner decisions 2026-12-01, 2026-12-08). A
// search of several rooms cannot go into a quote (plan 10): the row says so instead.
function RateActions({
  offer,
  row,
  snapshotId,
  quotes,
  quoteId,
  severalRooms,
}: {
  offer: Offer;
  row: number; // the rate's place in the table: its form's id (never built from supplier ids)
  snapshotId: string;
  quotes: QuoteChoice[];
  quoteId: string | null;
  severalRooms: boolean;
}) {
  const formId = `book-rate-${row}`;
  return (
    <>
      <form id={formId} method="get" action="/book/new" className="flex items-center gap-2">
        <input type="hidden" name="s" value={snapshotId} />
        <input type="hidden" name="p" value={offer.propertyId} />
        {/* The room and the rate together: a rate id alone can repeat across rooms. */}
        <input type="hidden" name="r" value={offerRef(offer)} />
        {offer.bedGroups.length === 1 ? <input type="hidden" name="b" value={offer.bedGroups[0]!.id} /> : null}
        {offer.bedGroups.length > 1 ? (
          <select name="b" aria-label="Bed type" defaultValue={offer.bedGroups[0]?.id} className={`${inputUnsized} w-auto min-w-0 max-w-[150px] text-base sm:text-xs`}>
            {offer.bedGroups.map((bed) => (
              <option key={bed.id} value={bed.id}>
                {bed.description}
              </option>
            ))}
          </select>
        ) : null}
        <button type="submit" className={`${btnPrimary} whitespace-nowrap`}>
          Book
        </button>
      </form>
      {severalRooms ? <p className="basis-full text-xs text-muted md:text-right">{QUOTES_ONE_ROOM}</p> : <AddToQuote formId={formId} quotes={quotes} defaultQuoteId={quoteId} action={addToQuoteAction} variant="link" />}
    </>
  );
}

// Screen 09: one hotel of a search, with every rate the supplier returned and what Expedia
// requires on this page (AP1, AP2, AP3, BP3, BP4, BP5), grouped by room type (rooms-table.tsx).
// The rates come from the search's stored snapshot, scoped to the agency; the price is checked
// again before booking (plan 3). Which supplier a rate is from is never shown here.
export default async function HotelPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const { agencyId, userId } = await requireAgent();
  const { id, propertyId } = await params;
  const query = await searchParams;
  const now = new Date();
  const summary = await searchSummary(agencyId, id, now);
  if (!summary) notFound();

  const back = keptParams(query);
  const backHref = resultsHref(id, back);
  const backLink = (
    <Link href={backHref} className={link}>
      ← Back to hotels
    </Link>
  );

  let data;
  try {
    data = await getHotelOffers({ agencyId, userId }, id, propertyId, now);
  } catch (error) {
    if (!(error instanceof SearchRateLimited)) throw error;
    return (
      <main className="mx-auto flex w-[min(1260px,calc(100%-40px))] flex-col gap-4 py-8">
        {backLink}
        <p role="alert" className={alertError}>
          {error.message}
        </p>
      </main>
    );
  }
  if (!data) {
    if (summary.expired) {
      return (
        <main className="mx-auto flex w-[min(1260px,calc(100%-40px))] flex-col gap-4 py-8">
          {backLink}
          <div role="alert" className={`${alertInfo} flex flex-wrap items-center justify-between gap-3`}>
            <span>These prices expired (they are kept for 30 minutes). Search again for current prices.</span>
            {/* One click runs the same search again and opens its results. */}
            <form action={searchAgainAction}>
              <input type="hidden" name="snapshotId" value={id} />
              {back.get("quote") ? <input type="hidden" name="quote" value={back.get("quote") ?? ""} /> : null}
              <SubmitButton className={btnSecondary} pendingText="Searching…">
                Search again
              </SubmitButton>
            </form>
          </div>
        </main>
      );
    }
    notFound();
  }

  const { offers, content, hotel } = data;
  // Apolles' service charge of each rate (plan 2026-12-25), worked out on the server.
  const charges = new Map(offers.map((offer, i) => [offer, data.serviceCharge[i] ?? 0]));
  const name = content?.name ?? hotel.name;
  const stay = stayText(summary);
  const address = content ? [content.address.line1, content.address.city, content.address.countryCode].filter(Boolean).join(", ") : hotel.city;
  // Room filters (screen 09): room name, free cancellation only, price order. Names differ from
  // the results filters (kept for "Back to hotels").
  const one = (v: string | string[] | undefined) => ((Array.isArray(v) ? v[0] : v) ?? "").slice(0, 60);
  const roomText = one(query.rq).trim().toLowerCase();
  const freeOnly = one(query.rf) === "1";
  const desc = one(query.rs) === "price_desc";
  const sorted = offers
    .filter((o) => !roomText || `${o.roomName} ${o.bedGroups.map((b) => b.description).join(" ")}`.toLowerCase().includes(roomText))
    // Free cancellation still ahead: the one rule (src/lib/cancellation.ts), the same as the
    // label, the results filter and the booking's deadline. Never one already over.
    .filter((o) => !freeOnly || freeCancellation(o, now) !== null)
    .sort((a, b) => (desc ? b.price.total.minor - a.price.total.minor : a.price.total.minor - b.price.total.minor));
  const filtered = roomText !== "" || freeOnly;
  // Plan 5b: "Add to quote" lists the agency's open quotes; one opened from a quote is preselected.
  const quoteId = quoteParam(query.quote);
  const severalRooms = summary.rooms.length > 1;
  const quotes = severalRooms ? [] : (await openQuotes(agencyId, quoteId)).map((q) => ({ id: q.id, label: q.label }));

  return (
    <main className="mx-auto flex w-[min(1260px,calc(100%-40px))] flex-col gap-6 py-6">
      {backLink}

      <header className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <HotelPhoto url={content?.heroImage?.url} alt={name} className="h-28 w-full rounded-[14px] sm:w-44" />
        <div>
          <h1 className="flex flex-wrap items-center gap-3 font-semibold text-[34px] leading-tight text-ink">
            {name} <Stars rating={content?.starRating ?? hotel.starRating} />
          </h1>
          <p className="text-[13px] text-muted">{address}</p>
          <p className="mt-1 text-[13px] text-[#3a3e48]">
            {shortDate(summary.checkin)} to {shortDate(summary.checkout)} · {stay}
          </p>
        </div>
      </header>

      <section aria-labelledby="rooms-title">
        <h2 id="rooms-title" className={sectionTitle}>
          Room options <span className="text-sm font-normal text-muted">{filtered ? `${sorted.length} of ${offers.length}` : offers.length} {offers.length === 1 ? "rate" : "rates"}</span>
        </h2>
        <form method="get" className="mt-3 flex flex-wrap items-end gap-3 text-[13px]">
          {[...back.entries()].map(([k, v], i) => (
            <input key={`${k}-${i}`} type="hidden" name={k} value={v} />
          ))}
          <label className="flex flex-col gap-1 font-semibold text-[#3a3e48]">
            Room name
            <input type="search" name="rq" defaultValue={one(query.rq)} maxLength={60} placeholder="e.g. Ocean view, King" className="rounded-[10px] border border-line bg-white px-3 py-2 font-normal" />
          </label>
          <label className="flex items-center gap-2 pb-2">
            <input type="checkbox" name="rf" value="1" defaultChecked={freeOnly} className="h-4 w-4 accent-brand" />
            Free cancellation only
          </label>
          <label className="flex flex-col gap-1 font-semibold text-[#3a3e48]">
            Sort
            <select name="rs" defaultValue={desc ? "price_desc" : "price_asc"} className="rounded-[10px] border border-line bg-white px-3 py-2 font-normal">
              <option value="price_asc">Price: low to high</option>
              <option value="price_desc">Price: high to low</option>
            </select>
          </label>
          <button type="submit" className="rounded-[10px] border border-line bg-white px-4 py-2 font-semibold text-ink hover:border-brand">
            Apply
          </button>
          {filtered ? (
            <Link href={`/search/${id}/hotels/${propertyId}${back.toString() ? `?${back}` : ""}`} className={link}>
              Clear filters
            </Link>
          ) : null}
        </form>
        {sorted.length === 0 ? <p className="mt-3 text-sm text-muted">No room matches these filters. Clear the filters to see all rooms.</p> : null}
        {sorted.length > 0 ? (
          <RoomsTable
            groups={groupByRoomType(sorted)}
            stay={stay}
            now={now}
            serviceChargeOf={(offer) => charges.get(offer) ?? 0}
            renderActions={(offer, row) => <RateActions offer={offer} row={row} snapshotId={id} quotes={quotes} quoteId={quoteId} severalRooms={severalRooms} />}
          />
        ) : null}
      </section>

      {content ? (
        <>
          <Policies content={content} />
          <div className="grid gap-5 md:grid-cols-2">
            {content.description ? (
              <section aria-labelledby="about-title" className={`${card} bg-white p-5`}>
                <h2 id="about-title" className={sectionTitle}>
                  About the hotel
                </h2>
                <div className="mt-3">
                  <SupplierText html={content.description} />
                </div>
              </section>
            ) : null}
            {content.amenities.length > 0 ? (
              <section aria-labelledby="amenities-title" className={`${card} bg-white p-5`}>
                <h2 id="amenities-title" className={sectionTitle}>
                  Amenities
                </h2>
                <ul className="mt-3 grid grid-cols-2 gap-1.5 text-[13px] text-[#3a3e48]">
                  {content.amenities.slice(0, 40).map((a) => (
                    <li key={a}>✓ {a}</li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
          {content.images.length > 1 ? (
            <section aria-labelledby="photos-title" className={`${card} bg-white p-5`}>
              <h2 id="photos-title" className={sectionTitle}>
                Hotel photos
              </h2>
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {content.images.slice(0, 12).map((image, i) => (
                  <HotelPhoto key={i} url={image.url} alt={image.caption ?? name} className="h-36 w-full rounded-[10px]" />
                ))}
              </div>
            </section>
          ) : null}
        </>
      ) : (
        <p className="text-sm text-muted">Hotel details are not available right now. The rates above are current.</p>
      )}
      <p className="text-xs text-muted">Check-in and cancellation times are the hotel&apos;s local time.</p>
    </main>
  );
}
