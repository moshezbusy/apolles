import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { alertError, alertInfo, link, sectionTitle } from "@/components/ui";
import { HotelPhoto, Stars, shortDate, stayText } from "@/app/(agent)/search/parts";
import { RoomsTable, groupByRoomType } from "@/app/(agent)/search/rooms-table";
import { searchForAdmin } from "@/server/admin/searches";
import { requireAdmin } from "@/server/auth/guards";
import { SearchRateLimited } from "@/server/search/errors";
import { getHotelOffersForAdmin, searchSummary } from "@/server/search/search";
import { supplierLabel } from "@/server/supplier/label";

export const metadata: Metadata = { title: "Hotel rates · Admin · Apolles", robots: { index: false, follow: false } };

type Params = Promise<{ id: string; propertyId: string }>;

// Admin: every rate of one hotel of an agent's search, grouped by room type as the agent sees
// them, read only, with the supplier of each rate (owner decision 2026-12-01). Nothing to book,
// add or change. Read with the agencyId of the stored search itself, after requireAdmin.
export default async function AdminSearchHotelPage({ params }: { params: Params; searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const { userId } = await requireAdmin();
  const { id, propertyId } = await params;
  const now = new Date();
  const owner = await searchForAdmin(id);
  if (!owner) notFound();
  const summary = await searchSummary(owner.agencyId, id, now);
  if (!summary) notFound();
  const backLink = (
    <Link href={`/admin/searches/${encodeURIComponent(id)}`} className={link}>
      ← Back to the search
    </Link>
  );
  const shell = (body: React.ReactNode) => <main className="mx-auto flex w-[min(1100px,calc(100%-40px))] flex-1 flex-col gap-4 py-8">{body}</main>;

  let data;
  try {
    data = await getHotelOffersForAdmin(userId, owner.agencyId, id, propertyId, now);
  } catch (error) {
    if (!(error instanceof SearchRateLimited)) throw error;
    return shell(
      <>
        {backLink}
        <p role="alert" className={alertError}>
          {error.message}
        </p>
      </>,
    );
  }
  if (!data) {
    if (!summary.expired) notFound();
    return shell(
      <>
        {backLink}
        <p role="status" className={alertInfo}>
          This search expired (a search is kept for 30 minutes). When the agent searches again, open the new search from the list.
        </p>
      </>,
    );
  }

  const { offers, content, hotel } = data;
  const name = content?.name ?? hotel.name;
  const stay = stayText(summary);
  const address = content ? [content.address.line1, content.address.city, content.address.countryCode].filter(Boolean).join(", ") : hotel.city;
  const sorted = [...offers].sort((a, b) => a.price.total.minor - b.price.total.minor);
  return shell(
    <>
      {backLink}
      <header className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <HotelPhoto url={content?.heroImage?.url} alt={name} className="h-28 w-full rounded-[14px] sm:w-44" />
        <div>
          <h1 className="flex flex-wrap items-baseline gap-x-3 font-semibold text-[34px] leading-tight text-ink">
            {name} <Stars rating={content?.starRating ?? hotel.starRating} />
          </h1>
          <p className="text-[13px] text-muted">{address}</p>
          <p className="mt-1 text-[13px] text-[#3a3e48]">
            {shortDate(summary.checkin)} to {shortDate(summary.checkout)} · {stay}
          </p>
          <p className="text-[13px] text-muted">
            Searched by {owner.agentEmail} at {owner.agencyName}. You can look, not book.
          </p>
        </div>
      </header>
      <section aria-labelledby="rooms-title">
        <h2 id="rooms-title" className={sectionTitle}>
          Room options{" "}
          <span className="text-sm font-normal text-muted">
            {offers.length} {offers.length === 1 ? "rate" : "rates"}
          </span>
        </h2>
        <RoomsTable groups={groupByRoomType(sorted)} stay={stay} now={now} supplierOf={(offer) => supplierLabel(offer.supplier)} />
      </section>
    </>,
  );
}
