import Link from "next/link";
import type { ReactNode } from "react";
import { SupplierTag } from "@/components/SupplierTag";
import { card, link } from "@/components/ui";
import { formatMinor } from "@/lib/supplier-money";
import type { HotelCard } from "@/server/search/search";
import { boardLabel, cancellationLabel } from "../_components/rate-text";
import { HotelPhoto, Stars } from "./parts";

// One hotel of the results (screen 08; owner decision 2026-12-01): the name with its stars, the
// room behind the price with one line for its board and its cancellation, then the price with
// one line saying what it is for. The price is the supplier's total for the whole stay, never
// divided per night (BP5); something to pay at the hotel is always said (BP4).
// `children` are the card's actions (the agent's "Book this room" and "Add to quote").
// `supplierName` is given only by the admin's read-only view (requireAdmin): an agent page never
// passes it, so the tag is never drawn for an agent.
export function ResultCard({
  hotel,
  href,
  stay,
  now,
  supplierName,
  children,
}: {
  hotel: HotelCard;
  href: string;
  stay: string;
  now: Date;
  supplierName?: string | null;
  children?: ReactNode;
}) {
  const best = hotel.best;
  const cancel = best ? cancellationLabel(best.offer, now) : null;
  return (
    <article className={`${card} grid gap-4 bg-white p-3.5 sm:grid-cols-[140px_1fr_200px] md:grid-cols-[200px_1fr_230px] xl:grid-cols-[200px_1fr_280px]`}>
      <HotelPhoto url={hotel.heroImage?.url} alt={hotel.name} className="h-40 w-full rounded-[12px] sm:h-full sm:min-h-40" />
      <div className="flex min-w-0 flex-col gap-1.5 py-1">
        <h3 className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 font-serif text-[24px] leading-tight text-ink">
          <Link href={href} className="hover:underline">
            {hotel.name}
          </Link>
          <Stars rating={hotel.starRating} />
        </h3>
        <p className="text-[13px] text-muted">{hotel.city}</p>
        {best && cancel ? (
          <>
            <p className="mt-1 text-[13px] text-ink">
              <strong>Room:</strong> {best.offer.roomName}
            </p>
            <p data-rate-line className="text-[13px] text-ink">
              <span className="font-semibold">{boardLabel(best.offer.amenities)}</span> · <span className={`font-semibold ${cancel.refundable ? "text-[#2f7d4a]" : "text-[#9b3b2e]"}`}>{cancel.text}</span>
            </p>
            {best.otherRates > 0 ? (
              <Link href={href} className={`${link} mt-0.5 text-[13px]`}>
                View {best.otherRates} more room {best.otherRates === 1 ? "option" : "options"} →
              </Link>
            ) : null}
          </>
        ) : null}
      </div>
      <div className="flex flex-col justify-center gap-1 border-t border-line pt-3 sm:border-l sm:border-t-0 sm:pl-4 sm:pt-0 sm:text-right">
        {supplierName ? (
          <p>
            <SupplierTag name={supplierName} />
          </p>
        ) : null}
        <strong className="text-[22px] font-extrabold tabular-nums leading-tight text-ink">{formatMinor(hotel.minTotal.minor, hotel.minTotal.currency)}</strong>
        <span className="text-xs text-muted">Total for {stay}, taxes included</span>
        {hotel.feesAtProperty ? <span className="text-xs font-semibold text-[#6f5a20]">More to pay at the property</span> : null}
        {/* `relative`: the "Add to quote" menu hangs from this box's right edge. */}
        {children ? <div className="relative mt-2 flex w-full flex-col gap-2 text-left">{children}</div> : null}
      </div>
    </article>
  );
}
