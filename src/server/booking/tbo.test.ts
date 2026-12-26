import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/server/db";
import { startSearch } from "@/server/search/search";
import { SupplierOutcomeUnknown } from "@/server/supplier/expedia/client";
import { FakeSupplierAdapter } from "@/server/supplier/fake";
import { MultiSupplierAdapter } from "@/server/supplier/multi";
import type { BookInput, BookingSupplier, Offer, PriceBreakdown, PriceCheckRef, PriceCheckResult, RetrievedItinerary, SupplierAdapter, SupplierId } from "@/server/supplier/types";
import { credit, getBalance } from "@/server/wallet/ledger";
import { resetTestDb } from "@/test/db";
import { updateDraftGuests } from "./drafts";
import { checkConfirmedAtSupplier } from "./upkeep";
import { BookingInputInvalid, book, cancel, cancelQuote, conditionsKey, createDraft, prepareReview, reconcile, roomsOf } from "./service";

// A TBO booking from the search to the cancellation (docs/decisions/2026-12-25-tbo-third-supplier.md).
// The supplier is a stand-in kept in memory: nothing reaches the network and nothing real is
// booked or cancelled.

const NOW = new Date("2027-03-01T10:00:00.000Z");
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
const ctx = () => ({ agencyId: "A", userId: "u-A", supplierContext: {} });
const usd = (minor: number) => ({ minor, currency: "USD" });
const priceOf = (minor: number): PriceBreakdown => ({ total: usd(minor), lines: [{ kind: "room_rate", amount: usd(minor) }], dueAtProperty: [], dueAtPropertyTotal: null, nights: 2 });
const penalty = (minor: number, start = "2027-04-01T00:00:00+14:00") => ({ start, end: "2027-04-10T00:00:00Z", amount: usd(minor), nights: null, percent: null });

const TWO_ROOMS = [{ adults: 2, childAges: [] }, { adults: 1, childAges: [6] }];
const guest = (givenName: string, title?: string) => ({ givenName, familyName: "Levi", ...(title ? { title } : {}) });
const guestsTwo = [{ guests: [guest("Dana", "MRS"), guest("Avi", "MR")] }, { guests: [guest("Noa", "MS"), guest("Tom", "MR")] }];

class StandIn implements SupplierAdapter, BookingSupplier {
  log: string[] = [];
  refs: PriceCheckRef[] = [];
  booked: BookInput | null = null;
  status = "booked";
  note = false; // the layer's review note
  half: number | null = null; // the charge of a partial penalty; null: the whole price
  total = 20_001;
  check: () => PriceCheckResult = () => ({ status: "sold_out" });
  cancelAnswers: (() => void)[] = [];

  async searchAvailability() {
    const total = priceOf(this.total);
    total.dueAtProperty = [{ kind: "mandatory_fee", amount: { minor: 2_000, currency: "AED" }, localAmount: null }];
    total.dueAtPropertyTotal = { minor: 2_000, currency: "AED" };
    const split = this.rooms === 1 ? [total] : [priceOf(10_001), priceOf(10_000)];
    const offer: Offer = {
      propertyId: "11", roomId: "r1", roomName: "Deluxe Room", rateId: "t1", refundable: true,
      bedGroups: [{ id: "any", description: "Beds as in the room name", priceCheckToken: "offer-1" }],
      cancelPenalties: [penalty(this.half ?? this.total)], nonrefundableDateRanges: [], amenities: [], price: total, roomPrices: split, supplier: "tbo",
    };
    return [{ propertyId: "11", offers: [offer] }];
  }
  rooms = 2;
  async priceCheck(ref: PriceCheckRef) {
    this.log.push("priceCheck");
    this.refs.push(ref);
    return this.check();
  }
  async book(input: BookInput) {
    this.log.push("book");
    this.booked = input;
    return { itineraryId: "TB-1", links: {} };
  }
  private view(): RetrievedItinerary {
    return {
      itineraryId: "TB-1",
      ...(this.note ? { reviewNeeded: true } : {}),
      rooms: this.booked!.rooms.map((room, i) => ({ id: `ref-${i + 1}`, status: this.status as "booked", hotelConfirmationId: null, cancelLink: this.status === "booked" ? "ref" : null, givenName: room.givenName, familyName: room.familyName })),
    };
  }
  async findByAffiliateReference() {
    return this.booked ? this.view() : null;
  }
  async retrieve() {
    return this.view();
  }
  async cancelRoom() {
    this.log.push("cancel");
    const answer = this.cancelAnswers.shift();
    if (answer) answer();
    this.status = "cancelled";
  }
}

describe("a TBO booking", () => {
  let tbo: StandIn;
  const main = new FakeSupplierAdapter();
  const deps = (now: Date) => ({ supplierFor: (id: SupplierId) => (id === "tbo" ? tbo : main), now });

  beforeEach(async () => {
    await resetTestDb();
    vi.stubEnv("SUPPLIER_MODE", "fake"); // staging: several rooms are allowed with the demo supplier
    await db.agency.create({ data: { id: "A", name: "A", country: "IL", bankReference: "APL-A" } });
    await db.user.create({ data: { id: "u-A", email: "a@test.local", name: "A", role: "AGENT", agencyId: "A" } });
    await credit({ agencyId: "A", type: "TOPUP_BANK", amountCents: 500_000, reason: "test", idempotencyKey: "seed-topup" });
    await db.destination.create({ data: { id: "dubai", name: "Dubai", nameFull: "Dubai, United Arab Emirates", type: "city", countryCode: "AE", propertyCount: 1, seenRunId: "r" } });
    await db.property.create({ data: { id: "11", name: "Hotel 11", city: "Dubai", countryCode: "AE", rank: 1, expediaCollect: true, active: true, catalogSeenRunId: "r" } });
    await db.destinationProperty.create({ data: { destinationId: "dubai", propertyId: "11" } });
    tbo = new StandIn();
    tbo.check = () => final(20_001);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  function final(total: number, charge = total, over: Partial<Extract<PriceCheckResult, { price: unknown }>> = {}): PriceCheckResult {
    const each = Math.floor(total / 2);
    return {
      status: total === 20_001 ? "available" : "price_changed",
      price: priceOf(total),
      roomPrices: [priceOf(total - each), priceOf(each)],
      bookToken: `quote-${total}`,
      terms: { refundable: true, cancelPenalties: [penalty(charge)], remarks: ["Free breakfast", "Pay at hotel: Tourism fee 20 AED"] },
      ...over,
    };
  }

  async function draft(rooms: unknown = guestsTwo, over: Record<string, unknown> = {}) {
    const empty: SupplierAdapter = { searchAvailability: async () => [], priceCheck: async () => ({ status: "sold_out" }) };
    const { snapshotId } = await startSearch(ctx(), { destinationId: "dubai", checkin: "2027-04-10", checkout: "2027-04-12", rooms: TWO_ROOMS }, { adapter: new MultiSupplierAdapter(empty, tbo), now: NOW, content: async () => new Map() });
    return createDraft(ctx(), { snapshotId, propertyId: "11", rateId: "t1", bedGroupId: "any", rooms, leadEmail: "dana@example.com", leadPhone: { countryCode: "971", number: "501234567" }, ...over }, { now: NOW });
  }
  const read = (id: string) => db.booking.findUniqueOrThrow({ where: { id } });

  async function booked() {
    const { bookingId } = await draft();
    const review = await prepareReview(ctx(), bookingId, deps(later(1)));
    if (review.kind !== "ready") throw new Error("not ready");
    expect(await book(ctx(), bookingId, { acceptedTerms: true, expectedTotalMinor: review.booking.totalMinor, conditionsKey: conditionsKey(review.booking.rateRemarks) }, deps(later(2)))).toEqual({ kind: "confirmed", bookingId });
    return bookingId;
  }

  it("the review keeps the final price, policy and rate conditions together, and compares with the terms that were shown", async () => {
    const { bookingId } = await draft();
    expect(await read(bookingId)).toMatchObject({ supplier: "tbo", totalMinor: 20_001, rateRemarks: [] });
    tbo.check = () => final(20_003);
    const review = await prepareReview(ctx(), bookingId, deps(later(1)));
    expect(tbo.refs[0]!.shownTerms).toEqual({ refundable: true, totalMinor: 20_001, cancelPenalties: [penalty(20_001)] });
    expect(review).toMatchObject({ kind: "ready", priceChanged: true });
    const saved = await read(bookingId);
    expect(saved).toMatchObject({ totalMinor: 20_003, previousTotalMinor: 20_001, refundable: true, cancelPenalties: [penalty(20_003)], rateRemarks: ["Free breakfast", "Pay at hotel: Tourism fee 20 AED"] });
    expect(saved.freeCancelEndsAt).toEqual(new Date(Date.parse("2027-04-01T00:00:00+14:00") - 10 * 60_000));
    // The next check compares with the terms now shown.
    await prepareReview(ctx(), bookingId, deps(later(3)));
    expect(tbo.refs[1]!.shownTerms).toMatchObject({ totalMinor: 20_003 });
  });

  it("two rooms: booked as one with every guest and title, confirmed and charged once", async () => {
    const bookingId = await booked();
    expect(tbo.booked!.rooms).toEqual([
      { givenName: "Dana", familyName: "Levi", guests: guestsTwo[0]!.guests, adults: 2, childAges: [] },
      { givenName: "Noa", familyName: "Levi", guests: guestsTwo[1]!.guests, adults: 1, childAges: [6] },
    ]);
    const rooms = await roomsOf(await read(bookingId));
    expect(rooms.map((r) => [r.supplierRoomId, r.cancelLink, r.totalMinor])).toEqual([["ref-1", "ref", 10_001], ["ref-2", "ref", 10_000]]);
    expect(await getBalance("A")).toEqual({ balanceCents: 500_000 - 20_001, heldCents: 0 });
  });

  it("the cancellation charge is the whole stay's, once, not once per room", async () => {
    tbo.half = 5_000;
    tbo.check = () => final(20_001, 5_000);
    const bookingId = await booked();
    const booking = await read(bookingId);
    const at = new Date("2027-04-05T00:00:00Z");
    expect(cancelQuote(booking, await roomsOf(booking), at)).toEqual({ allowed: true, chargeMinor: 5_000, refundMinor: 15_001 });
    expect(await cancel(ctx(), bookingId, { expectedChargeMinor: 5_000 }, deps(at))).toEqual({ kind: "cancelled" });
    expect(await getBalance("A")).toEqual({ balanceCents: 500_000 - 5_000, heldCents: 0 });
  });

  it("an unclear cancel that is sent again later is charged by the later moment, once for the stay", async () => {
    tbo.half = 5_000;
    tbo.check = () => final(20_001, 5_000);
    const bookingId = await booked();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const free = new Date("2027-03-20T00:00:00Z");
    tbo.cancelAnswers = [() => { throw new SupplierOutcomeUnknown("no answer"); }];
    expect(await cancel(ctx(), bookingId, { expectedChargeMinor: 0 }, deps(free))).toMatchObject({ kind: "pending" });
    // Room 1's cancel went through after all: the whole booking is cancelled, at the first moment.
    tbo.status = "cancelled";
    expect(await reconcile(bookingId, deps(new Date("2027-04-05T00:00:00Z")))).toBe("cancelled");
    expect(await getBalance("A")).toEqual({ balanceCents: 500_000, heldCents: 0 });
    expect(tbo.log.filter((l) => l === "cancel")).toHaveLength(1);
  });

  it("the supplier shows the whole booking failed: not confirmed, and the money is released", async () => {
    const { bookingId } = await draft();
    const review = await prepareReview(ctx(), bookingId, deps(later(1)));
    if (review.kind !== "ready") throw new Error("not ready");
    tbo.status = "cancelled";
    expect(await book(ctx(), bookingId, { acceptedTerms: true, expectedTotalMinor: review.booking.totalMinor, conditionsKey: conditionsKey(review.booking.rateRemarks) }, deps(later(2)))).toEqual({ kind: "failed", bookingId });
    expect(await getBalance("A")).toEqual({ balanceCents: 500_000, heldCents: 0 });
  });

  it("a title and a short plain name are asked for, field by field, without naming the supplier; also when editing", async () => {
    const wrong = [{ guests: [guest("Dana", "MRS"), guest("Avi")] }, { guests: [guest("N", "MS"), { givenName: "Tom", familyName: "Montgomery Featherstonehaugh", title: "MR" }] }];
    const error = await draft(wrong).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BookingInputInvalid);
    expect((error as BookingInputInvalid).fieldMessages).toEqual({
      "rooms.0.guests.1.title": "Choose a title.",
      "rooms.1.guests.0.givenName": "Use 2 to 25 letters for this rate.",
      "rooms.1.guests.1.familyName": "Use 2 to 25 letters for this rate.",
    });
    expect((error as Error).message).not.toMatch(/tbo/i);
    const { bookingId } = await draft();
    const edit = { rooms: wrong, leadEmail: "dana@example.com", leadPhone: { countryCode: "971", number: "501234567" } };
    await expect(updateDraftGuests(ctx(), bookingId, edit)).rejects.toBeInstanceOf(BookingInputInvalid);
    await updateDraftGuests(ctx(), bookingId, { ...edit, rooms: guestsTwo });
  });

  it("special requests do not reach this supplier's hotels, so none is taken (never a false promise)", async () => {
    await expect(draft(guestsTwo, { specialRequests: { options: ["HIGH_FLOOR"], text: "" } })).rejects.toThrow("This rate does not take special requests. Remove them, or ask the hotel directly.");
    await expect(draft(guestsTwo, { specialRequests: { options: [], text: "" } })).resolves.toBeTruthy();
  });

  it("rate conditions that changed after the page was drawn: nothing is held or sent until they are read", async () => {
    const { bookingId } = await draft();
    const review = await prepareReview(ctx(), bookingId, deps(later(1)));
    if (review.kind !== "ready") throw new Error("not ready");
    const terms = { refundable: true, cancelPenalties: [penalty(20_001)], remarks: ["No breakfast"] };
    tbo.check = () => final(20_001, 20_001, { terms });
    await prepareReview(ctx(), bookingId, deps(later(3))); // another tab
    const seen = { acceptedTerms: true, expectedTotalMinor: 20_001 };
    for (const key of [conditionsKey(review.booking.rateRemarks), undefined]) expect(await book(ctx(), bookingId, { ...seen, conditionsKey: key }, deps(later(4)))).toMatchObject({ kind: "review_again" });
    expect(tbo.log).not.toContain("book");
    expect(await book(ctx(), bookingId, { ...seen, conditionsKey: conditionsKey(["No breakfast"]) }, deps(later(4)))).toMatchObject({ kind: "confirmed" });
  });

  it("a note the supplier layer leaves only after the confirmation still reaches an admin", async () => {
    const bookingId = await booked();
    expect((await read(bookingId)).needsAttention).toBe(false);
    const queued = await db.job.findMany({ where: { kind: "booking.reconcile", payload: { path: ["bookingId"], equals: bookingId } }, orderBy: { runAt: "asc" } });
    expect(queued.map((job) => job.runAt)).toEqual(expect.arrayContaining([later(8), later(62)]));
    await reconcile(bookingId, deps(later(8)));
    expect((await read(bookingId)).needsAttention).toBe(false); // no note: nothing
    vi.spyOn(console, "error").mockImplementation(() => {});
    tbo.note = true;
    await reconcile(bookingId, deps(later(62)));
    expect(await read(bookingId)).toMatchObject({ status: "CONFIRMED", needsAttention: true });
    expect(await getBalance("A")).toEqual({ balanceCents: 500_000 - 20_001, heldCents: 0 });
  });

  it("a cancellation still waiting with nothing sent is charged once for the stay when it is sent", async () => {
    tbo.half = 5_000;
    tbo.check = () => final(20_001, 5_000);
    const bookingId = await booked();
    vi.spyOn(console, "error").mockImplementation(() => {});
    // The agent cancelled while it was free, and the app stopped before anything was sent.
    await db.booking.update({ where: { id: bookingId }, data: { status: "CANCEL_PENDING", cancelChargeMinor: 0, cancelRequestedAt: new Date("2027-03-20T00:00:00Z") } });
    expect(await reconcile(bookingId, deps(new Date("2027-04-05T00:00:00Z")))).toBe("cancelled");
    expect(await getBalance("A")).toEqual({ balanceCents: 500_000 - 5_000, heldCents: 0 });
    expect(await read(bookingId)).toMatchObject({ cancelChargeMinor: 5_000 });
  });

  it("the daily check sees a note left hours later, tells an admin once, and never about a booking the agent cancelled", async () => {
    const bookingId = await booked();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
    tbo.note = true;
    const day = (n: number) => deps(new Date(Date.parse("2027-04-05T06:00:00Z") + n * 86_400_000));
    expect(await checkConfirmedAtSupplier("window", day(0))).toMatchObject({ flagged: 1 });
    await db.booking.update({ where: { id: bookingId }, data: { needsAttention: false } }); // an admin dealt with it
    expect(await checkConfirmedAtSupplier("window", day(1))).toMatchObject({ checked: 1, flagged: 0 });
    await reconcile(bookingId, day(1));
    expect((await read(bookingId)).needsAttention).toBe(false);
  });

  it("with Apolles' service charge: held and charged once on top, and a cancellation keeps the same share of it, once for the stay", async () => {
    await db.agency.update({ where: { id: "A" }, data: { serviceChargeType: "FIXED", serviceChargeValue: 1_000 } }); // USD 10 a room
    tbo.half = 5_000;
    tbo.check = () => final(20_001, 5_000);
    const { bookingId } = await draft();
    const review = await prepareReview(ctx(), bookingId, deps(later(1)));
    if (review.kind !== "ready") throw new Error("not ready");
    expect(review.booking).toMatchObject({ totalMinor: 20_001, serviceChargeMinor: 2_000, rateRemarks: ["Free breakfast", "Pay at hotel: Tourism fee 20 AED"] });
    expect(tbo.refs[0]!.shownTerms).toMatchObject({ totalMinor: 20_001 }); // the supplier's terms, without our charge
    const confirm = { acceptedTerms: true, conditionsKey: conditionsKey(review.booking.rateRemarks) };
    expect(await book(ctx(), bookingId, { ...confirm, expectedTotalMinor: 20_001 }, deps(later(2)))).toMatchObject({ kind: "review_again" });
    expect(await book(ctx(), bookingId, { ...confirm, expectedTotalMinor: 22_001 }, deps(later(2)))).toMatchObject({ kind: "confirmed" });
    expect(await getBalance("A")).toEqual({ balanceCents: 500_000 - 22_001, heldCents: 0 });
    // 5,000 of 20,001 kept by the supplier: 499 of our 2,000 (rounded down).
    const at = new Date("2027-04-05T00:00:00Z");
    const booking = await read(bookingId);
    expect(cancelQuote(booking, await roomsOf(booking), at)).toEqual({ allowed: true, chargeMinor: 5_499, refundMinor: 16_502 });
    expect(await cancel(ctx(), bookingId, { expectedChargeMinor: 5_499 }, deps(at))).toEqual({ kind: "cancelled" });
    expect(await getBalance("A")).toEqual({ balanceCents: 500_000 - 5_499, heldCents: 0 });
  });
});
