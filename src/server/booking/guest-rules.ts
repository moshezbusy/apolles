import { fitsShortName } from "@/lib/guest-name";
import type { SupplierId } from "@/server/supplier/types";

// What a rate asks of the guest details beyond the usual, by its supplier. TBO (owner decision
// 2026-12-25): a title for every guest (asked for, never guessed), short plain names, and no
// special requests (they do not reach its hotels, so taking one would be a false promise).
// The screens get these answers only, never the supplier's name.
export type GuestRules = { titleRequired: boolean; shortNames: boolean; specialRequests: boolean };

const USUAL: GuestRules = { titleRequired: false, shortNames: false, specialRequests: true };
const RULES: Record<SupplierId, GuestRules> = {
  expedia: USUAL,
  hotelbeds: USUAL,
  tbo: { titleRequired: true, shortNames: true, specialRequests: false },
};

export function guestRules(supplier: SupplierId | undefined): GuestRules {
  return RULES[supplier ?? "expedia"]; // no supplier on an offer: the main one
}

export const NO_SPECIAL_REQUESTS = "This rate does not take special requests. Remove them, or ask the hotel directly.";

type Guest = { givenName: string; familyName: string; title?: string | undefined };

// What is wrong, by the input's own paths ("rooms.0.guests.1.title"); empty: all is well.
export function guestRuleProblems(rules: GuestRules, rooms: { guests: Guest[] }[]): Record<string, string> {
  const problems: Record<string, string> = {};
  rooms.forEach((room, r) =>
    room.guests.forEach((guest, i) => {
      if (rules.titleRequired && !guest.title) problems[`rooms.${r}.guests.${i}.title`] = "Choose a title.";
      if (!rules.shortNames) return;
      for (const field of ["givenName", "familyName"] as const) {
        if (!fitsShortName(guest[field])) problems[`rooms.${r}.guests.${i}.${field}`] = "Use 2 to 25 letters for this rate.";
      }
    }),
  );
  return problems;
}
