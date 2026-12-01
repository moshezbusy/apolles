import type { ReactNode } from "react";
import { SupplierTag } from "@/components/SupplierTag";
import { cellTop, cellWide, tbody, tr } from "@/components/ui";
import { roomTypeKey } from "@/server/supplier/multi";
import type { Offer } from "@/server/supplier/types";
import { CancellationPolicy, PriceDetails } from "../_components/hotel-info";
import { boardLabel, cancellationLabel } from "../_components/rate-text";

// The rates of one hotel (screen 09; owner decision 2026-12-01): grouped by room type, with one
// header for each room type (its name and its bed options, once) and a compact row for each
// rate: board | cancellation | price | actions. What Expedia requires on this screen stays: the
// bed-type notice (AP1), the cancellation label and full policy (AP2, BP3), the price lines
// (BP5) and what is paid at the property (BP4).

export type RoomGroup = { key: string; name: string; beds: string[]; offers: Offer[] };

// Rates of the same room type together, in the order the rates come (the page sorts them by
// price, so a room type sits where its first rate does). Room types are matched the way the
// two-supplier search matches them (roomTypeKey: case, accents, punctuation, word order and the
// word "room" do not count), so one room offered by two suppliers is one group; it carries the
// first rate's name. `beds`: every bed option of the group's rates, once each.
export function groupByRoomType(offers: Offer[]): RoomGroup[] {
  const groups = new Map<string, RoomGroup>();
  for (const offer of offers) {
    const key = roomTypeKey(offer.roomName) || offer.roomName.trim().toLowerCase();
    let group = groups.get(key);
    if (!group) {
      group = { key, name: offer.roomName, beds: [], offers: [] };
      groups.set(key, group);
    }
    group.offers.push(offer);
    for (const bed of offer.bedGroups) {
      if (!group.beds.some((known) => known.toLowerCase() === bed.description.toLowerCase())) group.beds.push(bed.description);
    }
  }
  return [...groups.values()];
}

// "Free cancellation until Sat, Dec 12, 2026, 00:00 hotel time": the claim, then its deadline on
// a line of its own, so the column reads at a glance. The words are the one wording
// (src/lib/cancellation.ts), only split.
function CancellationCell({ offer, now }: { offer: Offer; now: Date }) {
  const cancel = cancellationLabel(offer, now);
  const at = cancel.kind === "free" ? cancel.text.indexOf(" until ") : -1;
  const colour = cancel.refundable ? "text-[#2f7d4a]" : "text-[#9b3b2e]";
  return (
    <>
      <p className="text-[13.5px] leading-snug">
        {at > 0 ? (
          <>
            <span className={`font-bold ${colour}`}>{cancel.text.slice(0, at)}</span> <span className="block text-xs text-[#37413d]">{cancel.text.slice(at + 1)}</span>
          </>
        ) : (
          <span className={`font-bold ${colour}`}>{cancel.text}</span>
        )}
      </p>
      <details className="mt-1">
        <summary className="cursor-pointer text-xs font-semibold text-brand">Cancellation policy</summary>
        <div className="mt-1.5">
          <CancellationPolicy
            refundable={offer.refundable}
            penalties={offer.cancelPenalties}
            nonrefundableDateRanges={offer.nonrefundableDateRanges}
            total={offer.price.total}
            nights={offer.price.nights}
          />
        </div>
      </details>
    </>
  );
}

function RateRow({
  offer,
  stay,
  now,
  supplierName,
  actions,
}: {
  offer: Offer;
  stay: string;
  now: Date;
  supplierName: string | null;
  actions: ReactNode;
}) {
  const board = boardLabel(offer.amenities);
  const named = offer.amenities.join(", ");
  return (
    <tr className={`${tr} align-top`}>
      <td data-label="Board" className={cellTop}>
        <p className="text-[13.5px] font-bold text-ink">{board}</p>
        {/* What the supplier named (plan 8f), when it says more than the board does. */}
        {named !== "" && named.toLowerCase() !== board.toLowerCase() ? <p className="mt-0.5 text-xs text-muted">{named}</p> : null}
      </td>
      <td data-label="Cancellation" className={cellTop}>
        <CancellationCell offer={offer} now={now} />
      </td>
      <td data-label="Price" className={cellTop}>
        <PriceDetails price={offer.price} stay={stay} compact />
      </td>
      {supplierName ? (
        <td data-label="Supplier" className={cellTop}>
          <SupplierTag name={supplierName} />
        </td>
      ) : null}
      {actions ? (
        <td data-label="" className={`${cellTop} ${cellWide}`}>
          <div className="flex flex-wrap items-start gap-2 md:justify-end">{actions}</div>
        </td>
      ) : null}
    </tr>
  );
}

const headCell = "px-4 py-3 font-semibold";

// `renderActions`: the buttons of a rate (the agent's "Book room" and "Add to quote"); without
// it there is no actions column. `supplierOf`: given only by the admin's read-only view
// (requireAdmin), it adds the "Supplier" column; an agent page never passes it.
// The card has no overflow clipping, so the "Add to quote" menu of a row is never cut off.
export function RoomsTable({
  groups,
  stay,
  now,
  supplierOf,
  renderActions,
}: {
  groups: RoomGroup[];
  stay: string;
  now: Date;
  supplierOf?: (offer: Offer) => string;
  renderActions?: (offer: Offer) => ReactNode;
}) {
  const columns = 3 + (supplierOf ? 1 : 0) + (renderActions ? 1 : 0);
  return (
    <div className="mt-3 rounded-[18px] border border-line bg-white shadow-[0_14px_36px_rgba(19,47,39,0.08)]">
      <table className="w-full text-left text-sm max-md:block">
        <thead className="bg-brand text-paper max-md:hidden">
          <tr>
            <th className={`${headCell} w-[21%] rounded-tl-[17px]`}>Board</th>
            <th className={`${headCell} w-[27%]`}>Cancellation</th>
            <th className={`${headCell} ${renderActions ? "w-[22%]" : ""} ${supplierOf || renderActions ? "" : "rounded-tr-[17px]"}`}>Price · {stay}</th>
            {supplierOf ? <th className={`${headCell} ${renderActions ? "" : "rounded-tr-[17px]"}`}>Supplier</th> : null}
            {renderActions ? (
              <th className={`${headCell} rounded-tr-[17px]`}>
                <span className="sr-only">Book</span>
              </th>
            ) : null}
          </tr>
        </thead>
        {groups.map((group) => (
          <tbody key={group.key} className={`${tbody} border-t border-line first:border-t-0`}>
            <tr className="bg-cream max-md:block">
              <th scope="rowgroup" colSpan={columns} className="px-4 py-2.5 text-left font-normal max-md:block max-md:first:rounded-t-[17px]">
                <span className="block text-[15px] font-bold text-ink">{group.name}</span>
                <span className="block text-xs text-[#37413d]">
                  {group.beds.length > 0 ? `${group.beds.join(" or ")}. ` : ""}
                  <span className="text-muted">Bed type is a request and not guaranteed.</span>
                </span>
              </th>
            </tr>
            {group.offers.map((offer) => (
              <RateRow key={`${offer.roomId}-${offer.rateId}`} offer={offer} stay={stay} now={now} supplierName={supplierOf ? supplierOf(offer) : null} actions={renderActions ? renderActions(offer) : null} />
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}
