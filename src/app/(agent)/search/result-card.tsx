import Link from "next/link";
import type { ReactNode } from "react";
import { SupplierTag } from "@/components/SupplierTag";
import { card, pillGreen } from "@/components/ui";
import { formatMinor } from "@/lib/supplier-money";
import type { HotelCard } from "@/server/search/search";
import { cancellationLabel } from "../_components/rate-text";
import { HotelPhoto, Stars } from "./parts";

// One hotel of the results (screen 08; owner decision 2026-12-08, calmer design): the name with
// its stars, the area, one green tag "Free cancellation until ..." only when the room behind the
// price has it, then the price as the biggest thing on the card with one small line saying what
// it is for. The room, its board and its full policy are chosen on the hotel page. The price is
// the supplier's total for the whole stay, never divided per night (BP5); something to pay at the
// hotel is always said (BP4).
// Kept low (UX review 2026-12-12, item 2): a short photo and tight padding, so a laptop screen
// shows more hotels than the three and a half the taller card did.
// `children` is the card's one action (the agent's "Choose room").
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
    <article className={`${card} grid gap-3 bg-white p-3 sm:grid-cols-[120px_1fr_200px] sm:items-center md:grid-cols-[150px_1fr_230px] xl:grid-cols-[150px_1fr_260px]`}>
      <HotelPhoto url={hotel.heroImage?.url} alt={hotel.name} className="h-36 w-full rounded-xl sm:h-24" />
      <div className="flex min-w-0 flex-col gap-1 py-0.5">
        <h3 className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 text-[20px] font-semibold leading-tight text-ink">
          <Link href={href} className="hover:underline">
            {hotel.name}
          </Link>
          <Stars rating={hotel.starRating} />
        </h3>
        <p className="text-[13px] text-muted">{hotel.city}</p>
        {cancel?.kind === "free" ? (
          <p data-free-cancel className={`${pillGreen} mt-1 w-fit`}>
            {cancel.text}
          </p>
        ) : null}
      </div>
      <div className="flex flex-col justify-center gap-1 border-t border-line pt-3 sm:border-t-0 sm:pr-2 sm:pt-0 sm:text-right">
        {supplierName ? (
          <p>
            <SupplierTag name={supplierName} />
          </p>
        ) : null}
        <strong className="text-[26px] font-bold tabular-nums leading-tight tracking-[-0.5px] text-ink">{formatMinor(hotel.minTotal.minor, hotel.minTotal.currency)}</strong>
        <span className="text-xs text-muted">Total for {stay}, taxes included</span>
        {hotel.feesAtProperty ? <span className="text-xs font-semibold text-[#6f5a20]">More to pay at the property</span> : null}
        {children ? <div className="mt-1.5 flex w-full flex-col">{children}</div> : null}
      </div>
    </article>
  );
}
