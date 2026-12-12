import { describe, expect, it } from "vitest";
import type { Offer } from "@/server/supplier/types";
import { boardLabel, cancellationLabel, cancellationTag, penaltyText } from "./rate-text";

const base: Offer = {
  propertyId: "1",
  roomId: "r",
  roomName: "Room",
  rateId: "x",
  refundable: true,
  bedGroups: [],
  cancelPenalties: [],
  nonrefundableDateRanges: [],
    amenities: [],
  price: { total: { minor: 1, currency: "USD" }, lines: [], dueAtProperty: [], dueAtPropertyTotal: null, nights: 1 },
  roomPrices: [{ total: { minor: 1, currency: "USD" }, lines: [], dueAtProperty: [], dueAtPropertyTotal: null, nights: 1 }],
};

describe("rate wording", () => {
  it("names the board of a rate from what it includes; nothing about meals is Room only (screens 08 and 09)", () => {
    expect(boardLabel([])).toBe("Room only");
    expect(boardLabel(["Free WiFi", "Free parking"])).toBe("Room only");
    expect(boardLabel(["Breakfast buffet", "Free WiFi"])).toBe("Breakfast");
    expect(boardLabel(["All inclusive"])).toBe("All inclusive");
    expect(boardLabel(["Half board"])).toBe("Half board");
    expect(boardLabel(["Full board"])).toBe("Full board");
  });

  it("a meal the board names do not cover is shown in the supplier's own words, never as Room only", () => {
    expect(boardLabel(["Free WiFi", "Dinner included"])).toBe("Dinner included");
    expect(boardLabel(["All meals"])).toBe("All meals");
    expect(boardLabel(["Lunch"])).toBe("Lunch");
    expect(boardLabel(["Dashboard access"])).toBe("Room only"); // "board" inside another word is not a meal
  });

  it("each penalty says when (hotel time, as the labels do) and how much", () => {
    expect(penaltyText({ start: "2027-04-07T00:00:00+02:00", end: "2027-04-10T00:00:00+02:00", amount: { minor: 12_345, currency: "USD" }, nights: null, percent: null })).toBe(
      "From Wed, Apr 7, 2027, 00:00 hotel time to Sat, Apr 10, 2027, 00:00 hotel time: cancellation charge USD 123.45.",
    );
    expect(penaltyText({ start: "2027-04-07T00:00:00Z", end: "2027-04-10T00:00:00Z", amount: null, nights: 1, percent: null })).toContain("1 night");
    expect(penaltyText({ start: "2027-04-07T00:00:00Z", end: "2027-04-10T00:00:00Z", amount: null, nights: null, percent: "50%" })).toContain("50% of the total");
  });

  const NOW = new Date("2027-03-01T10:00:00.000Z");
  const penalties = [
    { start: "2027-04-09T00:00:00+02:00", end: "2027-04-10T00:00:00+02:00", amount: null, nights: 1, percent: null },
    { start: "2027-04-07T00:00:00+02:00", end: "2027-04-09T00:00:00+02:00", amount: null, nights: 1, percent: null },
  ];

  it("labels: non-refundable, or free cancellation until the earliest charge, in one wording", () => {
    expect(cancellationLabel({ ...base, refundable: false }, NOW)).toEqual({ refundable: false, kind: "non_refundable", text: "Non-refundable" });
    expect(cancellationLabel({ ...base, cancelPenalties: penalties }, NOW)).toEqual({
      refundable: true,
      kind: "free",
      text: "Free cancellation until Wed, Apr 7, 2027, 00:00 hotel time",
    });
  });

  it("never claims free cancellation the supplier did not give", () => {
    // Refundable with no charge listed: no deadline was named.
    expect(cancellationLabel(base, NOW)).toEqual({ refundable: false, kind: "unknown", text: "Cancellation charges may apply" });
    // Nights that cannot be refunded.
    expect(cancellationLabel({ ...base, cancelPenalties: penalties, nonrefundableDateRanges: [{ start: "2027-04-10", end: "2027-04-11" }] }, NOW)).toEqual({
      refundable: false,
      kind: "charges",
      text: "Cancellation charges apply",
    });
    // The deadline is already over.
    expect(cancellationLabel({ ...base, cancelPenalties: penalties }, new Date("2027-04-08T00:00:00Z")).text).toBe("Cancellation charges apply");
    // Not refundable with a charge of part of the price: charges apply, not "non-refundable".
    const part = [{ start: "2027-03-01T00:00:00+02:00", end: "2027-04-10T00:00:00+02:00", amount: null, nights: null, percent: "50%" }];
    expect(cancellationLabel({ ...base, refundable: false, cancelPenalties: part }, NOW).text).toBe("Cancellation charges apply");
  });

  // Fix 2026-12-12 (UX review, item 1): rates of one room that all said "Cancellation charges
  // apply" looked the same, so each rate's tag now says what sets it apart.
  it("a tag per rate: green free, red non-refundable, amber charges with when or how much", () => {
    expect(cancellationTag({ ...base, cancelPenalties: penalties }, NOW)).toEqual({
      tone: "green",
      label: "Free cancellation",
      detail: "until Wed, Apr 7, 2027, 00:00 hotel time",
    });
    expect(cancellationTag({ ...base, refundable: false }, NOW)).toEqual({ tone: "red", label: "Non-refundable", detail: null });
    expect(cancellationTag(base, NOW)).toEqual({ tone: "amber", label: "Cancellation charges may apply", detail: null });
    // A charge already running: how much it is if cancelled now.
    const part = [{ start: "2027-03-01T00:00:00+02:00", end: "2027-04-10T00:00:00+02:00", amount: { minor: 12_000, currency: "USD" }, nights: null, percent: null }];
    const price = { ...base.price, total: { minor: 50_000, currency: "USD" } };
    expect(cancellationTag({ ...base, refundable: false, cancelPenalties: part, price }, NOW)).toEqual({
      tone: "amber",
      label: "Cancellation charges",
      detail: "If cancelled now: USD 120.00",
    });
    // No charge yet, but not free (nights that cannot be refunded): when the first charge starts.
    expect(cancellationTag({ ...base, cancelPenalties: penalties, nonrefundableDateRanges: [{ start: "2027-04-10", end: "2027-04-11" }] }, NOW)).toEqual({
      tone: "amber",
      label: "Cancellation charges",
      detail: "from Wed, Apr 7, 2027, 00:00 hotel time",
    });
    // Charges listed but every date has passed and none runs now: the plain wording.
    const over = [{ start: "2027-01-01T00:00:00Z", end: "2027-02-01T00:00:00Z", amount: null, nights: 1, percent: null }];
    expect(cancellationTag({ ...base, refundable: false, cancelPenalties: over, price: { ...price, nights: 3 } }, NOW)).toEqual({ tone: "amber", label: "Cancellation charges apply", detail: null });
  });
});
