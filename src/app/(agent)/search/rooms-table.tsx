import { Fragment, type ReactNode } from "react";
import { pillAmber, pillGreen, pillRed, tbody } from "@/components/ui";
import type { Offer } from "@/server/supplier/types";
import { CancellationPolicy, PriceDetails } from "../_components/hotel-info";
import { boardLabel, cancellationTag, type CancellationTone } from "../_components/rate-text";

// The rates of one hotel (screen 09; owner decision 2026-12-01): grouped by room type, with one
// header for each room type (its name and its bed options, once) and a compact row for each
// rate: board | cancellation | price | actions. What Expedia requires on this screen stays: the
// bed-type notice (AP1), the cancellation label and full policy (AP2, BP3), the price lines
// (BP5) and what is paid at the property (BP4).

export type RoomGroup = { key: string; name: string; beds: string[]; offers: Offer[] };

// Rates of the same room type together, in the order the rates come (the page sorts them by
// price, so a room type sits where its first rate does). A room type is a room NAME: only case,
// accents, punctuation and spaces do not count. (The two-supplier merge matches names more
// loosely, word order aside; on screen that could put "1 King and 2 Twin" and "2 King and 1 Twin"
// under one header, so the screen groups only what reads the same.) The group carries the first
// rate's name. `beds`: every bed option of the group's rates, once each.
function roomNameKey(name: string): string {
  const key = name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return key || name.trim();
}

export function groupByRoomType(offers: Offer[]): RoomGroup[] {
  const groups = new Map<string, RoomGroup>();
  for (const offer of offers) {
    const key = roomNameKey(offer.roomName);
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

const TONE_PILL: Record<CancellationTone, string> = { green: pillGreen, red: pillRed, amber: pillAmber };

// One tag per rate (UX review 2026-12-12, item 1): green "Free cancellation" with its deadline,
// red "Non-refundable", or amber charges with how much if cancelled now or when they start, on a
// line of its own under the tag, so rates of one room that differ only here read apart at a
// glance. The full policy stays behind "Cancellation policy".
function CancellationCell({ offer, now, serviceChargeMinor }: { offer: Offer; now: Date; serviceChargeMinor: number }) {
  const tag = cancellationTag(offer, now);
  return (
    <>
      <p className="text-[13.5px] leading-snug">
        <span data-cancel-tone={tag.tone} className={TONE_PILL[tag.tone]}>
          {tag.label}
        </span>
        {tag.detail ? " " : null}
        {tag.detail ? <span className="mt-1 block text-xs text-[#3a3e48]">{tag.detail}</span> : null}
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
            serviceCharge={{ minor: serviceChargeMinor, currency: offer.price.total.currency }}
          />
        </div>
      </details>
    </>
  );
}

// A rate on a phone (owner's note 2026-12-12: the rows looked crowded and the room types ran
// together): the board and the price side by side on top, the cancellation under them, and the
// buttons on a line of their own under a thin rule. No column names: each part says what it is.
// Each room type is its own card, with space between them (RoomsTable). From md up: the table.
const rateRow = "align-top max-md:grid max-md:grid-cols-[1fr_auto] max-md:gap-x-4 max-md:gap-y-3 max-md:bg-white max-md:px-4 max-md:py-4";
const rateCell = "px-4 py-4 align-top max-md:block max-md:min-w-0 max-md:break-words max-md:p-0";

// `bed`: the rate's own bed, said on the row when its room type has more than one bed option and
// this rate comes with just one of them (the header then names every option, so the row must say
// which one "Book" and "Add to quote" send).
function RateRow({
  offer,
  stay,
  now,
  bed,
  actions,
  serviceChargeMinor,
}: {
  offer: Offer;
  stay: string;
  now: Date;
  bed: string | null;
  actions: ReactNode;
  serviceChargeMinor: number;
}) {
  const board = boardLabel(offer.amenities);
  const named = offer.amenities.join(", ");
  return (
    <tr className={rateRow}>
      <td data-label="Board" className={`${rateCell} max-md:col-start-1 max-md:row-start-1`}>
        <p className="text-[13.5px] font-bold text-ink">{board}</p>
        {/* What the supplier named (plan 8f), when it says more than the board does. */}
        {named !== "" && named.toLowerCase() !== board.toLowerCase() ? <p className="mt-0.5 text-xs text-muted">{named}</p> : null}
        {bed ? (
          <p data-rate-bed className="mt-0.5 text-xs text-[#3a3e48]">
            {bed}
          </p>
        ) : null}
      </td>
      <td data-label="Cancellation" className={`${rateCell} max-md:col-span-2 max-md:row-start-2`}>
        <CancellationCell offer={offer} now={now} serviceChargeMinor={serviceChargeMinor} />
      </td>
      <td data-label="Price" className={`${rateCell} max-md:col-start-2 max-md:row-start-1 max-md:text-right`}>
        <PriceDetails price={offer.price} stay={stay} compact serviceChargeMinor={serviceChargeMinor} />
      </td>
      {actions ? (
        <td data-label="" className={`${rateCell} max-md:col-span-2 max-md:border-t max-md:border-[#eceff5] max-md:pt-3`}>
          {/* `relative`: the "Add to quote" menu hangs from this box's right edge. */}
          <div className="relative flex flex-wrap items-center gap-x-3 gap-y-2 max-md:justify-between md:items-start md:justify-end">{actions}</div>
        </td>
      ) : null}
    </tr>
  );
}

const headCell = "px-4 py-3 font-semibold";

// `renderActions`: the buttons of a rate (the agent's "Book" and "Add to quote"); without
// it there is no actions column. It gets the rate's place in the table (0, 1, 2, ...), for an id
// that no other row has (supplier ids joined together could run into each other).
// The card has no overflow clipping, so the "Add to quote" menu of a row is never cut off.
export function RoomsTable({
  groups,
  stay,
  now,
  renderActions,
  serviceChargeOf,
  renderBelow,
}: {
  groups: RoomGroup[];
  stay: string;
  now: Date;
  renderActions?: (offer: Offer, row: number) => ReactNode;
  // Apolles' service charge of a rate (plan 2026-12-25); none: 0.
  serviceChargeOf?: (offer: Offer) => number;
  // A full-width row under a rate: the admin's own search only (2026-12-25); agents' pages pass none.
  renderBelow?: (offer: Offer, row: number) => ReactNode;
}) {
  const columns = 3 + (renderActions ? 1 : 0);
  // Each rate's place in the whole table, counted across the room types.
  const firstRow = groups.map((_, i) => groups.slice(0, i).reduce((n, g) => n + g.offers.length, 0));
  return (
    <div className="mt-3 rounded-[18px] border border-line bg-white shadow-[0_14px_36px_rgba(12,13,14,0.08)] max-md:border-0 max-md:bg-transparent max-md:shadow-none">
      <table className="w-full text-left text-sm max-md:block">
        <thead className="bg-brand text-paper max-md:hidden">
          <tr>
            <th className={`${headCell} w-[19%] rounded-tl-[17px]`}>Board</th>
            <th className={`${headCell} w-[25%]`}>Cancellation</th>
            <th className={`${headCell} ${renderActions ? "w-[20%]" : ""} ${renderActions ? "" : "rounded-tr-[17px]"}`}>Price · {stay}</th>
            {renderActions ? (
              <th className={`${headCell} rounded-tr-[17px]`}>
                <span className="sr-only">Book</span>
              </th>
            ) : null}
          </tr>
        </thead>
        {groups.map((group, g) => (
          <tbody key={group.key} className={`${tbody} group border-t border-line max-md:mt-4 max-md:overflow-hidden max-md:rounded-[17px] max-md:border max-md:bg-white max-md:shadow-[0_8px_24px_rgba(12,13,14,0.07)] max-md:first-of-type:mt-0`}>
            <tr className="max-md:block">
              <th scope="rowgroup" colSpan={columns} className="bg-cream px-4 py-2.5 text-left font-normal max-md:block max-md:group-first-of-type:rounded-t-[17px]">
                <span className="block text-[15px] font-bold text-ink">{group.name}</span>
                <span className="block text-xs text-[#3a3e48]">
                  {group.beds.length > 0 ? `${group.beds.join(" or ")}. ` : ""}
                  <span className="text-muted">Bed type is a request and not guaranteed.</span>
                </span>
              </th>
            </tr>
            {group.offers.map((offer, i) => {
              const row = (firstRow[g] ?? 0) + i;
              const below = renderBelow ? renderBelow(offer, row) : null;
              return (
                <Fragment key={row}>
                  <RateRow
                    offer={offer}
                    stay={stay}
                    now={now}
                    bed={group.beds.length > 1 && offer.bedGroups.length === 1 ? (offer.bedGroups[0]?.description ?? null) : null}
                    actions={renderActions ? renderActions(offer, row) : null}
                    serviceChargeMinor={serviceChargeOf?.(offer) ?? 0}
                  />
                  {below ? (
                    <tr className="max-md:block">
                      <td data-label="" colSpan={columns} className="px-4 pb-4 max-md:block">
                        {below}
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        ))}
      </table>
    </div>
  );
}
