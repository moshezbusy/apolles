import { card, sectionTitle } from "@/components/ui";
import { hasNoCancelDeadline, isNonRefundable } from "@/lib/cancellation";
import type { Money } from "@/lib/supplier-money";
import { toBlocks } from "@/lib/supplier-text";
import { feesAtProperty } from "@/server/supplier/price";
import type { CancelPenalty, PriceBreakdown, PropertyContent } from "@/server/supplier/types";
import { DUE_LABEL, LINE_LABEL, SERVICE_CHARGE_LABEL, money, penaltyText } from "./rate-text";

// Hotel and rate details shared by the hotel page (09), review & book (11) and the booking
// summary (12), so each shows the policies and prices the same way. Supplier text is always
// shown as plain text (toBlocks), never as HTML.

// Supplier text, shown as plain paragraphs and list items (never as HTML).
export function SupplierText({ html }: { html: string | null | undefined }) {
  const blocks = toBlocks(html);
  if (blocks.length === 0) return null;
  const items = blocks.filter((b) => b.kind === "li");
  return (
    <div className="flex flex-col gap-1.5 text-[13.5px] leading-relaxed text-[#3a3e48]">
      {blocks
        .filter((b) => b.kind === "p")
        .map((b, i) => (
          <p key={`p${i}`}>{b.text}</p>
        ))}
      {items.length > 0 ? (
        <ul className="list-disc pl-5">
          {items.map((b, i) => (
            <li key={`li${i}`}>{b.text}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

// `folded` (review and book, owner decision 2026-12-08): the same policies, all together in one
// box (AP3), behind a "Show" the agent opens; the box and its title are always on the page.
export function Policies({ content, folded = false }: { content: PropertyContent; folded?: boolean }) {
  if (!folded) {
    return (
      <section id="policies" aria-labelledby="policies-title" className={`${card} bg-white p-5`}>
        <h2 id="policies-title" className={sectionTitle}>
          Policies
        </h2>
        <PolicyList content={content} />
      </section>
    );
  }
  return (
    <section id="policies" aria-labelledby="policies-title" className={`${card} bg-white p-5`}>
      <h2 id="policies-title" className={sectionTitle}>
        Hotel policies
      </h2>
      <details className="group">
        <summary className="flex cursor-pointer list-none items-baseline justify-between gap-3 text-xs text-muted [&::-webkit-details-marker]:hidden">
          <span>Check-in, check-out, fees and what to know before you go</span>
          <span className="text-sm font-semibold text-brand group-open:hidden">Show</span>
          <span className="hidden text-sm font-semibold text-brand group-open:inline">Hide</span>
        </summary>
        <PolicyList content={content} />
      </details>
    </section>
  );
}

function PolicyList({ content }: { content: PropertyContent }) {
  const { checkin, checkout, fees } = content;
  const checkinTime = [checkin.beginTime, checkin.endTime].filter(Boolean).join(" to ");
  return (
      <dl className="mt-4 grid gap-5 md:grid-cols-2">
        <div>
          <dt className="text-sm font-bold text-ink">Check-in</dt>
          <dd className="mt-1 flex flex-col gap-1.5 text-[13.5px] text-[#3a3e48]">
            {checkinTime ? <p>From {checkinTime}</p> : null}
            {checkin.minAge ? <p>Minimum check-in age: {checkin.minAge}</p> : null}
            <SupplierText html={checkin.instructions} />
          </dd>
        </div>
        <div>
          <dt className="text-sm font-bold text-ink">Check-out</dt>
          <dd className="mt-1 text-[13.5px] text-[#3a3e48]">{checkout.time ? `By ${checkout.time}` : "See the hotel's instructions"}</dd>
        </div>
        {checkin.specialInstructions ? (
          <div>
            <dt className="text-sm font-bold text-ink">Special instructions</dt>
            <dd className="mt-1">
              <SupplierText html={checkin.specialInstructions} />
            </dd>
          </div>
        ) : null}
        {fees.mandatory || fees.optional ? (
          <div>
            <dt className="text-sm font-bold text-ink">Fees</dt>
            <dd className="mt-1 flex flex-col gap-2">
              <SupplierText html={fees.mandatory} />
              <SupplierText html={fees.optional} />
            </dd>
          </div>
        ) : null}
        {content.knowBeforeYouGo ? (
          <div className="md:col-span-2">
            <dt className="text-sm font-bold text-ink">Know before you go</dt>
            <dd className="mt-1">
              <SupplierText html={content.knowBeforeYouGo} />
            </dd>
          </div>
        ) : null}
      </dl>
  );
}


// The supplier's total and its lines (BP5), then anything paid at the property (BP4): the fees
// one by one when the supplier lists them, and its total when no fee is listed or the list does
// not add up to it. `compact` is the form for a rate row of the rooms table (screen 09): a
// smaller total, and the "Total for ..." line only below md, where the column's header (which
// says it) is hidden.
// `serviceChargeMinor`: Apolles' own service charge on this price (plan 2026-12-25). Above 0, the
// big number is what the agency pays, and under the supplier's own lines (unchanged, BP5) the
// supplier's total and the charge each have a line of their own, the charge said to be Apolles'.
export function PriceDetails({ price, stay, compact = false, serviceChargeMinor = 0 }: { price: PriceBreakdown; stay: string; compact?: boolean; serviceChargeMinor?: number }) {
  const atProperty = feesAtProperty(price);
  const charged = serviceChargeMinor > 0;
  const pays: Money = { minor: price.total.minor + serviceChargeMinor, currency: price.total.currency };
  return (
    <div>
      <p className={`${compact ? "text-[17px] leading-tight" : "text-[20px]"} font-extrabold tabular-nums text-ink`}>{money(pays)}</p>
      <p className={`text-xs text-muted ${compact ? "md:hidden" : ""}`}>Total for {stay}</p>
      <dl className={`${compact ? "mt-1 max-w-[230px]" : "mt-2"} flex flex-col gap-0.5 text-xs text-[#3a3e48]`}>
        {price.lines.map((line) => (
          <div key={line.kind} className="flex justify-between gap-3">
            <dt>{LINE_LABEL[line.kind]}</dt>
            <dd className="whitespace-nowrap tabular-nums">{money(line.amount)}</dd>
          </div>
        ))}
        {charged ? (
          <>
            <div data-supplier-total className="mt-0.5 flex justify-between gap-3 border-t border-line pt-0.5">
              <dt>Hotel price</dt>
              <dd className="whitespace-nowrap tabular-nums">{money(price.total)}</dd>
            </div>
            <div data-service-charge className="flex justify-between gap-3">
              <dt>{SERVICE_CHARGE_LABEL}</dt>
              <dd className="whitespace-nowrap tabular-nums">{money({ minor: serviceChargeMinor, currency: price.total.currency })}</dd>
            </div>
          </>
        ) : null}
      </dl>
      {atProperty.due ? (
        <div className={`${compact ? "mt-1.5 max-w-[280px]" : "mt-2.5"} rounded-[9px] border border-[#eadfbe] bg-[#fff9e9] p-2 text-xs text-[#6f5a20]`}>
          <p className="font-bold">Paid at the property, not included in the total</p>
          <ul className="mt-1 flex flex-col gap-0.5">
            {price.dueAtProperty.map((fee, i) => (
              <li key={i}>
                {DUE_LABEL[fee.kind]}: {fee.localAmount ? `${money(fee.localAmount)} (about ${money(fee.amount)})` : money(fee.amount)}
              </li>
            ))}
            {atProperty.total ? (
              <li>
                {price.dueAtProperty.length > 0 ? "All fees at the property" : "Fees at the property"}: {money(atProperty.total)}
              </li>
            ) : null}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

// The full cancellation policy (BP3), including non-refundable stay dates. The closing line
// follows the one free-cancellation rule (src/lib/cancellation.ts): free cancellation is never
// promised when the supplier named no deadline, and a rate with a charge of part of the price
// is not called non-refundable. `total` and `nights` (the stay's price), when given, tell a
// full charge from a partial one.
export function CancellationPolicy({
  refundable,
  penalties,
  nonrefundableDateRanges,
  total,
  nights,
  serviceCharge,
}: {
  refundable: boolean;
  penalties: CancelPenalty[];
  nonrefundableDateRanges: { start: string; end: string }[];
  total?: Money;
  nights?: number;
  // Apolles' service charge on this rate (plan 2026-12-25): kept in the same share as the hotel's.
  serviceCharge?: Money;
}) {
  const terms = { refundable, cancelPenalties: penalties, nonrefundableDateRanges, ...(total && nights ? { price: { total, nights } } : {}) };
  return (
    <ul className="flex flex-col gap-1 text-xs text-[#3a3e48]">
      {penalties.map((p, i) => (
        <li key={i}>{penaltyText(p)}</li>
      ))}
      {nonrefundableDateRanges.map((r, i) => (
        <li key={`n${i}`}>
          Non-refundable for stay dates {r.start} to {r.end}.
        </li>
      ))}
      {isNonRefundable(terms) ? (
        <li>This rate cannot be cancelled or changed without paying the full amount.</li>
      ) : !refundable ? (
        <li>This rate is not fully refundable: the charges above apply.</li>
      ) : null}
      {hasNoCancelDeadline(terms) ? <li>No free cancellation deadline was given for this rate. Cancellation charges may apply.</li> : null}
      {serviceCharge && serviceCharge.minor > 0 ? (
        <li data-service-charge-terms>
          The charges above are the hotel&apos;s. The affiliate service charge (by Apolles) of {money(serviceCharge)} is refunded in the same share as the hotel&apos;s price: if the hotel keeps part of its price, the same part of this charge is kept.
        </li>
      ) : null}
    </ul>
  );
}
