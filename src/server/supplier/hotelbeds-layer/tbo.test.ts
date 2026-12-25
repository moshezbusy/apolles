import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/server/db";
import { SupplierNotSent, SupplierOutcomeUnknown, SupplierRequestRejected } from "@/server/supplier/expedia/client";
import type { BookInput, CancelPenalty, PriceCheckRef } from "@/server/supplier/types";
import { resetTestDb } from "@/test/db";
import { SupplierLayer } from "./adapter";
import { OFFER_ID, QUOTE_ID, REFERENCE, bookingAnswer, quoteAnswer, rateOffer, searchAnswer } from "./fixtures";
import { sameTerms } from "./terms";

// TBO through the supplier layer (docs/decisions/2026-12-25-tbo-third-supplier.md): what differs
// from Hotelbeds. fetch is replaced: nothing here reaches the network, and nothing is cancelled.

const ENV = { APP_ENV: "staging", SUPPLIER_LAYER_URL: "http://apolles-suppliers:8080", SUPPLIER_LAYER_API_KEY: "k".repeat(32) };
const HOTEL = "tbo-1376565";
const ROOM = { adults: 2, childAges: [] };
const QUERY = { propertyIds: ["900"], checkin: "2027-04-10", checkout: "2027-04-12", occupancies: [ROOM], countryCode: "IL", nationality: "IL" };
const links = async () => new Map([["900", HOTEL]]);

let calls: { url: string; body: unknown }[] = [];
// One answer per call, in order; the last one repeats.
function answers(...list: [number, unknown][]) {
  let i = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const [status, body] = list[Math.min(i++, list.length - 1)]!;
      calls.push({ url, body: init.body ? JSON.parse(init.body as string) : undefined });
      return new Response(JSON.stringify(body), { status });
    }),
  );
}

const tbo = (env: Record<string, string> = ENV) => new SupplierLayer("tbo", { links, env });
const name = "Deluxe Room,1 King Bed,NonSmoking";
const room = (occupancyIndex: number, roomName = name) => ({ occupancyIndex, supplierRoomCode: roomName, roomName });
const offerOf = (over: Record<string, unknown> = {}) => rateOffer({ supplierId: "tbo", hotelId: HOTEL, rooms: [room(0)], ...over });
const twoRooms = (over: Record<string, unknown> = {}) =>
  offerOf({ rooms: [room(0), room(1)], occupancy: [{ adults: 2, childrenAges: [] }, { adults: 1, childrenAges: [6] }], total: { minor: 20_001, currency: "USD" }, cancellation: { refundable: true, penalties: [{ from: "2027-04-08T00:00:00+14:00", amount: { minor: 20_001, currency: "USD" } }] }, ...over });
const TWO = [ROOM, { adults: 1, childAges: [6] }];

const guest = (givenName: string, title?: "MR" | "MRS" | "MS") => ({ givenName, familyName: "Levi", ...(title ? { title } : {}) });
const bookInput = (rooms: BookInput["rooms"]): BookInput => ({
  bookToken: Buffer.from(JSON.stringify({ q: QUOTE_ID, m: 24_680, c: "USD" })).toString("base64url"),
  affiliateReferenceId: REFERENCE,
  lead: { givenName: "Dana", familyName: "Levi", email: "dana@example.com", phone: { countryCode: "972", number: "501234567" } },
  rooms,
});
const roomOne = { givenName: "Dana", familyName: "Levi", guests: [guest("Dana", "MRS"), guest("Avi", "MR")], adults: 2, childAges: [] };
const roomTwo = { givenName: "Noa", familyName: "Levi", guests: [guest("Noa", "MS"), guest("Tom", "MR")], adults: 1, childAges: [6] };

describe("supplier layer adapter (TBO)", () => {
  beforeEach(async () => {
    await resetTestDb();
    calls = [];
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe("search", () => {
    it("asks TBO only, marks its offers and its log rows, and never takes Hotelbeds' offers", async () => {
      answers([200, searchAnswer([offerOf(), rateOffer({ hotelId: HOTEL })])]);
      const [hotel] = await tbo().searchAvailability(QUERY);
      expect(calls[0]!.body).toMatchObject({ suppliers: ["tbo"], hotelIds: [HOTEL], nationality: "IL", currency: "USD" });
      expect(hotel!.offers).toHaveLength(1);
      expect(hotel!.offers[0]).toMatchObject({ supplier: "tbo", roomName: "Deluxe Room, 1 King Bed, NonSmoking", price: { total: { minor: 24_680, currency: "USD" } } });
      expect(JSON.stringify([hotel!.offers[0]!.rateId, hotel!.offers[0]!.roomId])).not.toMatch(/tbo/i);
      expect(await db.supplierCallLog.findMany({ select: { supplier: true } })).toEqual([{ supplier: "tbo" }]);
    });

    it("fees paid at the hotel stay in the hotel's currency and never join the USD price", async () => {
      answers([200, searchAnswer([offerOf({ payAtHotel: [{ minor: 2_000, currency: "AED" }, { minor: 1_050, currency: "AED" }] })])]);
      const [hotel] = await tbo().searchAvailability(QUERY);
      const { price } = hotel!.offers[0]!;
      expect(price.total).toEqual({ minor: 24_680, currency: "USD" });
      expect(price.dueAtProperty).toEqual([
        { kind: "mandatory_fee", amount: { minor: 2_000, currency: "AED" }, localAmount: null },
        { kind: "mandatory_fee", amount: { minor: 1_050, currency: "AED" }, localAmount: null },
      ]);
      expect(price.dueAtPropertyTotal).toEqual({ minor: 3_050, currency: "AED" });
    });

    it("fees in two currencies have no one total", async () => {
      answers([200, searchAnswer([offerOf({ payAtHotel: [{ minor: 2_000, currency: "AED" }, { minor: 500, currency: "USD" }] })])]);
      const [hotel] = await tbo().searchAvailability(QUERY);
      expect(hotel!.offers[0]!.price.dueAtProperty).toHaveLength(2);
      expect(hotel!.offers[0]!.price.dueAtPropertyTotal).toBeNull();
    });

    it("the price itself is USD only: the Hotelbeds staging conversion is never used for TBO", async () => {
      answers([200, searchAnswer([offerOf({ total: { minor: 20_000, currency: "EUR" } })])]);
      expect(await tbo({ ...ENV, HOTELBEDS_FX_CURRENCY: "EUR", HOTELBEDS_FX_TO_USD: "1.0850" }).searchAvailability(QUERY)).toEqual([]);
    });

    it("several rooms: one offer, one price per room, adding up to the total to the cent", async () => {
      answers([200, searchAnswer([twoRooms()])]);
      const [hotel] = await tbo().searchAvailability({ ...QUERY, occupancies: TWO });
      expect(calls[0]!.body).toMatchObject({ rooms: [{ adults: 2, childrenAges: [] }, { adults: 1, childrenAges: [6] }] });
      const offer = hotel!.offers[0]!;
      expect(offer.price.total.minor).toBe(20_001);
      expect(offer.roomPrices.map((p) => p.total.minor)).toEqual([10_001, 10_000]);
      expect(offer.cancelPenalties[0]!.amount).toEqual({ minor: 20_001, currency: "USD" }); // the whole stay's
    });

    it("rooms in another order, a missing room or two kinds of room are never sold as asked", async () => {
      answers([200, searchAnswer([twoRooms({ occupancy: [{ adults: 1, childrenAges: [6] }, { adults: 2, childrenAges: [] }] }), twoRooms({ rooms: [room(0)] }), twoRooms({ rooms: [room(0), room(1, "Suite")] })])]);
      expect(await tbo().searchAvailability({ ...QUERY, occupancies: TWO })).toEqual([]);
    });

    it("beyond TBO's limits (6 rooms, 6 adults or 4 children a room), or with no nationality, it is not asked", async () => {
      answers([200, searchAnswer([])]);
      for (const over of [{ occupancies: Array(7).fill(ROOM) }, { occupancies: [{ adults: 7, childAges: [] }] }, { occupancies: [{ adults: 2, childAges: [1, 2, 3, 4, 5] }] }, { nationality: "", countryCode: "" }]) {
        expect(await tbo().searchAvailability({ ...QUERY, ...over })).toEqual([]);
      }
      expect(calls).toHaveLength(0);
      await tbo().searchAvailability({ ...QUERY, occupancies: Array(6).fill({ adults: 6, childAges: [1, 2, 3, 4] }) });
      expect(calls).toHaveLength(1);
    });
  });

  it("a non-refundable rate's stand-in charge \"from 1970\" is not shown as a date", async () => {
    answers([200, searchAnswer([offerOf({ cancellation: { refundable: false, penalties: [{ from: "1970-01-01T00:00:00Z", amount: { minor: 24_680, currency: "USD" } }] } })])]);
    const [hotel] = await tbo().searchAvailability(QUERY);
    expect(hotel!.offers[0]).toMatchObject({ refundable: false, cancelPenalties: [] });
  });

  it("a rate whose cancellation terms are not fully known, or a fee in a currency we cannot show, is not sold", async () => {
    const usd = (minor: number) => ({ minor, currency: "USD" });
    const full = { from: "2027-04-08T00:00:00Z", amount: usd(24_680) };
    const sold = async (over: Record<string, unknown>) => {
      answers([200, searchAnswer([offerOf(over)])]);
      return (await tbo().searchAvailability(QUERY)).length === 1;
    };
    expect(await sold({ cancellation: { refundable: true, penalties: [full] } })).toBe(true);
    expect(await sold({ cancellation: { refundable: true, penalties: [full], text: "Weekly 1 from 01-04-2027" } })).toBe(false);
    expect(await sold({ cancellation: { refundable: true, penalties: [] } })).toBe(false);
    // Already being charged: a part now and all of it later. We would show one amount and charge another.
    expect(await sold({ cancellation: { refundable: false, penalties: [{ from: "2027-03-01T00:00:00Z", amount: usd(5_000) }, full] } })).toBe(false);
    expect(await sold({ cancellation: { refundable: false, penalties: [full] } })).toBe(true);
    expect(await sold({ payAtHotel: [{ minor: 100, currency: "NIS" }] })).toBe(false);
  });

  it("the supplier's name goes in all its forms, other words stay, and a very long text is quick", async () => {
    const quote = (remarks: string[]) => quoteAnswer({}, offerOf({ cancellation: { refundable: true, penalties: [{ from: "2027-04-08T00:00:00Z", amount: { minor: 24_680, currency: "USD" } }] }, remarks }));
    const hostile = "a-".repeat(24_000);
    answers([200, quote(["TBOH policy, TBO_Holidays: see https://api.tbotechnology.in/x.", "Travel Boutique Online or TekTravels", "help@tboholidays.com", "Outbound footboard (TBO)", "TBO-Non-Refundable, www.internetbooking.com, MyTBO", "www.travelboutiqueonline.com TravelBoutiqueOnline Travel-Boutique-Online", hostile])]);
    const started = Date.now();
    const result = await tbo().priceCheck({ propertyId: "900", roomId: "r", rateId: "t", token: OFFER_ID, occupancies: [ROOM], shownTerms: { refundable: true, totalMinor: 24_680, cancelPenalties: [{ start: "2027-04-08T00:00:00Z", end: "2027-04-10T00:00:00Z", amount: { minor: 24_680, currency: "USD" }, nights: null, percent: null }] } });
    if (result.status === "sold_out") throw new Error("unexpected");
    expect(result.terms!.remarks).toEqual(["the supplier policy, the supplier: see the supplier.", "the supplier or the supplier", "the supplier", "Outbound footboard (the supplier)", "the supplier-Non-Refundable, www.internetbooking.com, the supplier", "the supplier the supplier the supplier", hostile]);
    expect(Date.now() - started).toBeLessThan(1_500);
  });

  describe("price check", () => {
    const shown: CancelPenalty[] = [{ start: "2027-04-08T00:00:00+14:00", end: "2027-04-10T00:00:00Z", amount: { minor: 24_680, currency: "USD" }, nights: null, percent: null }];
    const ref = (over: Partial<PriceCheckRef> = {}): PriceCheckRef => ({ propertyId: "900", roomId: "r", rateId: "t", token: OFFER_ID, occupancies: [ROOM], shownTerms: { refundable: true, totalMinor: 24_680, cancelPenalties: shown }, ...over });
    const quoted = (total: number, penalty: number, from = "2027-04-08T00:00:00+14:00", over: Record<string, unknown> = {}) =>
      quoteAnswer({ priceChanged: true, cancellationChanged: true }, offerOf({ total: { minor: total, currency: "USD" }, cancellation: { refundable: true, penalties: [{ from, amount: { minor: penalty, currency: "USD" } }] }, ...over }));

    it("a cent of difference with the same dates and share is a new price, with the final terms", async () => {
      answers([200, quoted(24_681, 24_681, undefined, { remarks: ["Free breakfast", "Pay at hotel: Tourism fee 20 AED"] })]);
      const result = await tbo().priceCheck(ref());
      expect(result).toMatchObject({
        status: "price_changed",
        price: { total: { minor: 24_681 } },
        terms: { refundable: true, cancelPenalties: [{ start: "2027-04-08T00:00:00+14:00", amount: { minor: 24_681, currency: "USD" } }], remarks: ["Free breakfast", "Pay at hotel: Tourism fee 20 AED"] },
      });
    });

    it("another date, another share or no terms to compare with: the rate as shown is gone", async () => {
      answers([200, quoted(24_681, 24_681, "2027-04-07T00:00:00+14:00")], [200, quoted(24_681, 12_340)], [200, quoted(24_681, 24_681)]);
      expect(await tbo().priceCheck(ref())).toEqual({ status: "sold_out" });
      expect(await tbo().priceCheck(ref())).toEqual({ status: "sold_out" });
      const bare = ref();
      delete bare.shownTerms;
      expect(await tbo().priceCheck(bare)).toEqual({ status: "sold_out" });
    });

    it("new terms are caught also when the layer does not say so", async () => {
      const quote = quoted(24_680, 24_680, "2027-04-01T00:00:00+14:00");
      answers([200, { ...quote, priceChanged: false, cancellationChanged: false }]);
      expect(await tbo().priceCheck(ref())).toEqual({ status: "sold_out" });
    });

    it("the supplier's own name never reaches the texts the agent reads; the rest is kept whole", async () => {
      const long = "x".repeat(6_000);
      answers([200, quoted(24_680, 24_680, undefined, { remarks: ["Contact TBO Holidays or www.tboholidays.com for help", long] })]);
      const result = await tbo().priceCheck(ref());
      if (result.status === "sold_out") throw new Error("unexpected");
      expect(result.terms!.remarks).toEqual(["Contact the supplier or the supplier for help", long]);
    });
  });

  describe("same terms", () => {
    const p = (start: string, minor: number): CancelPenalty => ({ start, end: "2027-04-10T00:00:00Z", amount: { minor, currency: "USD" }, nights: null, percent: null });
    const base = { refundable: true, totalMinor: 10_000, cancelPenalties: [p("2027-04-08T00:00:00Z", 5_000)] };
    it("compares refundable, the moments and the share of the total, allowing for cent rounding", () => {
      expect(sameTerms(base, base)).toBe(true);
      expect(sameTerms(base, { ...base, totalMinor: 10_003, cancelPenalties: [p("2027-04-08T02:00:00+02:00", 5_002)] })).toBe(true);
      expect(sameTerms(base, { ...base, totalMinor: 20_000, cancelPenalties: [p("2027-04-08T00:00:00Z", 10_000)] })).toBe(true);
      expect(sameTerms(base, { ...base, cancelPenalties: [p("2027-04-08T00:00:00Z", 5_010)] })).toBe(false);
      expect(sameTerms(base, { ...base, refundable: false })).toBe(false);
      expect(sameTerms(base, { ...base, cancelPenalties: [] })).toBe(false);
      expect(sameTerms(base, { ...base, cancelPenalties: [p("not a date", 5_000)] })).toBe(false);
      expect(sameTerms(base, { ...base, cancelPenalties: [{ ...p("2027-04-08T00:00:00Z", 0), amount: null }] })).toBe(false);
    });
  });

  describe("book, look up and cancel", () => {
    it("sends every guest of every room with the title that was entered", async () => {
      answers([201, bookingAnswer({ supplierId: "tbo" })]);
      await tbo().book(bookInput([roomOne, roomTwo]));
      expect(calls[0]!.body).toMatchObject({
        guests: [
          [{ title: "Mrs", firstName: "Dana", type: "ADULT" }, { title: "Mr", firstName: "Avi", type: "ADULT" }],
          [{ title: "Ms", firstName: "Noa", type: "ADULT" }, { title: "Mr", firstName: "Tom", type: "CHILD", age: 6 }],
        ],
      });
      const log = await db.supplierCallLog.findFirstOrThrow();
      expect(JSON.stringify([log.requestBody, log.responseBody])).not.toMatch(/Dana|Levi|Noa/);
    });

    it("a missing title, a name TBO cannot take or too many rooms: nothing is sent, nothing is guessed", async () => {
      answers([201, bookingAnswer()]);
      for (const rooms of [
        [{ ...roomOne, guests: [guest("Dana", "MRS"), guest("Avi")] }],
        [{ ...roomOne, guests: [guest("D", "MRS"), guest("Avi", "MR")] }],
        Array(7).fill(roomOne),
        [],
      ]) {
        await expect(tbo().book(bookInput(rooms))).rejects.toBeInstanceOf(SupplierNotSent);
      }
      expect(calls).toHaveLength(0);
    });

    it("a booking of two rooms reads as two rooms, each with its own id and main guest", async () => {
      const guests = [[{ firstName: "Dana", lastName: "Levi" }, { firstName: "Avi", lastName: "Levi" }], [{ firstName: "Noa", lastName: "Levi" }]];
      answers([200, bookingAnswer({ guests })]);
      const found = await tbo().findByAffiliateReference({ affiliateReferenceId: REFERENCE, email: "d@e.co" });
      expect(found!.rooms).toEqual([
        { id: `${REFERENCE}-1`, status: "booked", hotelConfirmationId: "HC-88123", cancelLink: REFERENCE, givenName: "Dana", familyName: "Levi" },
        { id: `${REFERENCE}-2`, status: "booked", hotelConfirmationId: "HC-88123", cancelLink: REFERENCE, givenName: "Noa", familyName: "Levi" },
      ]);
    });

    it("cancel: the second room of a booking already cancelled as a whole is done; still active or unreadable is not", async () => {
      answers([409, { error: "NOT_CANCELLABLE" }], [200, bookingAnswer({ status: "CANCELLED", booked: false })]);
      await tbo().cancelRoom(REFERENCE);
      expect(calls.map((c) => c.url.replace(/.*\/v1/, ""))).toEqual([`/bookings/${REFERENCE}/cancel`, `/bookings/${REFERENCE}`]);
      answers([409, { error: "NOT_CANCELLABLE" }], [200, bookingAnswer()]);
      await expect(tbo().cancelRoom(REFERENCE)).rejects.toBeInstanceOf(SupplierOutcomeUnknown);
      answers([409, { error: "NOT_CANCELLABLE" }], [500, {}]);
      await expect(tbo().cancelRoom(REFERENCE)).rejects.toBeInstanceOf(SupplierOutcomeUnknown);
      answers([409, { error: "CANCEL_REFUSED" }]);
      await expect(tbo().cancelRoom(REFERENCE)).rejects.toBeInstanceOf(SupplierRequestRejected);
    });
  });
});
