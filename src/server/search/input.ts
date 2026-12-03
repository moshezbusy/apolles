import { z } from "zod";
import { isCountryCode } from "@/lib/countries";

// What an agent searches by (spec section 3, row 4), with Rapid's limits: check-in from today
// to 365 days ahead, 1 to 28 nights, 1 to 8 rooms (plan 10; Rapid: "Up to 8 rooms may be
// requested or booked at once"), and in each room 1 to 8 adults and up to 6 children aged 0-17.
// Rapid takes only the point of sale (the agency's country, TR2); the guests' nationality is for
// the suppliers that price by it (Hotelbeds, WebBeds).
// Whether more than one room is allowed at all is the search service's check (multiRoomAllowed).
//
// "Today" is not one date: while it is still the 1st in Honolulu it is already the 2nd in Tokyo,
// and the server's clock is UTC. So a check-in is accepted when it is today in ANY time zone on
// earth, which means: not before yesterday in UTC (time zones run from UTC-12 to UTC+14, so the
// local date is never more than one day behind the UTC date). An agent in the Americas in the
// evening can then search for tonight. A date that is already over at the hotel is refused by
// the supplier, and the search says "Check the dates and guests and search again" (search.ts).

const MAX_DAYS_AHEAD = 365;
const MAX_NIGHTS = 28;
export const MAX_ROOMS = 8;
const DAY_MS = 86_400_000;

export const roomSchema = z
  .object({
    adults: z.number().int().min(1).max(8),
    childAges: z.array(z.number().int().min(0).max(17)).max(6),
  })
  .strict();

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value; // no "2027-02-30"
});

export function searchInputSchema(now: Date) {
  const today = Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`);
  return z
    .object({
      destinationId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
      checkin: isoDate,
      checkout: isoDate,
      rooms: z.array(roomSchema).min(1).max(MAX_ROOMS),
      // The guests' nationality (owner decision 2026-12-03), ISO 3166-1 alpha-2. Absent: the
      // agency's country. Suppliers that price by it get it; the point of sale stays the agency's.
      nationality: z.string().refine(isCountryCode).optional(),
    })
    .strict()
    .superRefine((value, ctx) => {
      const checkin = Date.parse(`${value.checkin}T00:00:00.000Z`);
      const checkout = Date.parse(`${value.checkout}T00:00:00.000Z`);
      const nights = (checkout - checkin) / DAY_MS;
      if (checkin < today - DAY_MS || checkin > today + MAX_DAYS_AHEAD * DAY_MS) ctx.addIssue({ code: "custom", message: "check-in out of range", path: ["checkin"] });
      if (!(nights >= 1 && nights <= MAX_NIGHTS)) ctx.addIssue({ code: "custom", message: "1 to 28 nights", path: ["checkout"] });
    });
}

export type SearchInput = z.infer<ReturnType<typeof searchInputSchema>>;
