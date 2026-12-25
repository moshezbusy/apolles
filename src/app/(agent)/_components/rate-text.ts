import { type CancellationKind, cancellationSummary, hotelDateTime } from "@/lib/cancellation";
import { formatMinor, type Money } from "@/lib/supplier-money";
import { boardKey } from "@/lib/room-match";
import type { CancelPenalty, DueAtProperty, Offer, PriceLineKind } from "@/server/supplier/types";

// Wording for the hotel page (screen 09). Amounts are shown exactly as the supplier gave them.

export const LINE_LABEL: Record<PriceLineKind, string> = {
  room_rate: "Room",
  extra_person_fee: "Extra person fee",
  taxes_and_fees: "Taxes and fees",
  taxes: "Taxes",
  discount: "Discount",
  service_fee: "Service fee",
};

export { SERVICE_CHARGE_LABEL } from "@/lib/service-charge-label";

export const DUE_LABEL: Record<DueAtProperty["kind"], string> = {
  mandatory_fee: "Mandatory fee",
  resort_fee: "Resort fee",
  mandatory_tax: "Mandatory tax",
};

// The board (meal plan) of a rate in a few words, for the board line and column of screens 08 and
// 09 (owner decision 2026-12-01): read from what the rate includes, by the same rule that matches
// boards across suppliers (boardKey). A rate that names no meal at all is "Room only" there, so
// the column always says something. A meal the rule has no name for (dinner, lunch, "all meals")
// is shown in the supplier's own words, never as "Room only". Other screens still list what the
// supplier named (RateIncludes).
const BOARD_LABEL: Record<string, string> = {
  AI: "All inclusive",
  FB: "Full board",
  HB: "Half board",
  BB: "Breakfast",
};
const MEAL_WORDS = /\b(meals?|dinner|lunch|brunch|supper|board)\b/i;

export function boardLabel(amenities: readonly string[]): string {
  return BOARD_LABEL[boardKey([...amenities])] ?? amenities.find((named) => MEAL_WORDS.test(named)) ?? "Room only";
}

export function money(m: Money): string {
  return formatMinor(m.minor, m.currency);
}

function chargeText(p: CancelPenalty): string {
  return p.amount ? money(p.amount) : p.percent ? `${p.percent} of the total` : p.nights !== null ? `${p.nights} ${p.nights === 1 ? "night" : "nights"}` : "a fee";
}

// On screen in hotel time, the one wording of the cancellation labels (UX review 2026-12-12,
// item 4: the booking page showed these in UTC beside "hotel time" everywhere else).
export function penaltyText(p: CancelPenalty): string {
  return `From ${hotelDateTime(p.start)} to ${hotelDateTime(p.end)}: cancellation charge ${chargeText(p)}.`;
}

// The short label next to the price (AP2), by the one free-cancellation rule
// (src/lib/cancellation.ts): "Free cancellation until <weekday>, <date>, <time> hotel time" only
// while that deadline is still ahead; otherwise that charges apply, or "Non-refundable".
// `refundable` is true only for a free-cancellation claim (the green label).
export function cancellationLabel(
  offer: Pick<Offer, "refundable" | "cancelPenalties"> & Partial<Pick<Offer, "nonrefundableDateRanges" | "price">>,
  now: Date = new Date(),
): { refundable: boolean; kind: CancellationKind; text: string } {
  const { kind, text } = cancellationSummary(
    {
      refundable: offer.refundable,
      cancelPenalties: offer.cancelPenalties,
      nonrefundableDateRanges: offer.nonrefundableDateRanges ?? [],
      ...(offer.price ? { price: { total: offer.price.total, nights: offer.price.nights } } : {}),
    },
    now,
  );
  return { refundable: kind === "free", kind, text };
}

// The tag of one rate on the hotel page (UX review 2026-12-12, item 1): rates of one room that
// all read "Cancellation charges apply" looked the same, so the tag says what sets each apart.
// Green: free cancellation, with its deadline. Red: non-refundable. Amber: charges, with how much
// if cancelled now (a charge already running), or else when the first charge starts. The words
// come from the one free-cancellation rule (cancellationLabel); only the detail is added.
export type CancellationTone = "green" | "red" | "amber";

export function cancellationTag(
  offer: Pick<Offer, "refundable" | "cancelPenalties"> & Partial<Pick<Offer, "nonrefundableDateRanges" | "price">>,
  now: Date = new Date(),
): { tone: CancellationTone; label: string; detail: string | null } {
  const { kind, text } = cancellationLabel(offer, now);
  if (kind === "free") {
    const at = text.indexOf(" until ");
    return { tone: "green", label: text.slice(0, at), detail: text.slice(at + 1) };
  }
  if (kind === "non_refundable") return { tone: "red", label: text, detail: null };
  if (kind === "unknown") return { tone: "amber", label: text, detail: null };
  const time = now.getTime();
  const running = offer.cancelPenalties.find((p) => Date.parse(p.start) <= time && time < Date.parse(p.end));
  if (running) return { tone: "amber", label: "Cancellation charges", detail: `If cancelled now: ${chargeText(running)}` };
  const next = offer.cancelPenalties
    .filter((p) => Date.parse(p.start) > time)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0];
  if (next) return { tone: "amber", label: "Cancellation charges", detail: `from ${hotelDateTime(next.start)}` };
  return { tone: "amber", label: text, detail: null };
}
