import { createHash } from "node:crypto";
import { z } from "zod";
import { fitsShortName } from "@/lib/guest-name";
import { currencyExponent, type Money } from "@/lib/supplier-money";
import { db } from "@/server/db";
import {
  SupplierAuthError,
  SupplierError,
  SupplierNotSent,
  SupplierOutcomeUnknown,
  SupplierRequestRejected,
  SupplierUnavailable,
} from "@/server/supplier/expedia/client";
import type {
  AvailabilityQuery,
  BookInput,
  BookResult,
  BookingSupplier,
  CancelPenalty,
  DueAtProperty,
  GuestTitle,
  Occupancy,
  Offer,
  PriceBreakdown,
  PriceCheckRef,
  PriceCheckResult,
  PropertyOffers,
  RetrievedItinerary,
  SupplierAdapter,
  SupplierContext,
  SupplierRoomStatus,
} from "@/server/supplier/types";
import { type Env, type FxRule, type LayerEnvironment, type LayerSupplierId, convertToUsdMinor, layerEnvironment, readFxRule } from "./config";
import { type LayerAnswer, type LayerRequest, layerRequest } from "./client";
import { sameTerms } from "./terms";

// Hotelbeds (owner decision 2026-11-23) and TBO (2026-12-25, staging only) through the supplier
// layer service. The layer's API and answers are described in its README (branch
// claude/brave-goldberg-v7adee; with TBO: claude/tbo-supplier-layer). This adapter turns them into
// the platform's own supplier model; nothing outside this folder knows the layer. Which supplier
// it speaks for is given when it is made; what differs between them is in RULES below.
//
// - Hotels: the layer searches by its OWN hotel ids. Only the links an admin approved
//   (SupplierHotelMap, status APPROVED) are searched; an Expedia property without one gets none.
// - Hotelbeds: one room per search and booking (the layer refuses more until it is tested). TBO:
//   up to 6 rooms, booked, priced and cancelled as one. TBO gives one total for all the rooms: it
//   is split evenly over them for our room rows (the odd cents on the first rooms), and its
//   cancellation charges are for the whole stay.
// - Money: integer minor units. USD rates are kept as they are. Another currency is kept only
//   with the temporary staging conversion (config.ts); otherwise, and always in production, the
//   offer is dropped, as the Expedia adapter drops non-USD rates. TBO's fees paid at the hotel
//   come in the hotel's currency: they are kept as they are, never converted or added to USD.
// - Environment: outside production only "test" answers are used, in production only
//   "production" ones. An offer or quote from the other side is never sold.
// - Booking: the answer's `booked` decides, never the HTTP status. FAILED is a definite no;
//   any other status means the layer has the booking and its status is read again. Anything
//   that does not definitely mean "not booked" is SupplierOutcomeUnknown.
// - The booking reference: the platform's "APL-XXXXXXXX" (12 characters, A-Z, 2-9 and "-")
//   already fits the layer's clientReference rule; it is sent as it is, after a check.

const SEARCH_TIMEOUT_MS = 15_000; // the layer gives Hotelbeds up to 22 s; a slower answer is skipped
const QUOTE_TIMEOUT_MS = 30_000;
const BOOK_TIMEOUT_MS = 90_000; // the layer may look the booking up for ~20 s after an unclear answer
const READ_TIMEOUT_MS = 20_000;
const CANCEL_TIMEOUT_MS = 60_000;

export const CLIENT_REFERENCE = /^[A-Z0-9-]{6,20}$/;
const SAFE_ROOM_ID = /^[A-Za-z0-9._-]{1,64}$/;
const USD = "USD";

type Rules = {
  maxRooms: number;
  maxAdults: number; // in one room
  maxChildren: number; // in one room
  nationalityRequired: boolean;
  usdConversion: boolean; // the temporary staging conversion (config.ts) is Hotelbeds' only
  foreignFees: boolean; // fees paid at the hotel are kept in the hotel's currency
  finalTerms: boolean; // the price check's cancellation terms are compared and handed on
  guestTitles: boolean; // every guest needs a title and a short plain name
};
const NO_LIMIT = Number.MAX_SAFE_INTEGER;
const RULES: Record<LayerSupplierId, Rules> = {
  hotelbeds: { maxRooms: 1, maxAdults: NO_LIMIT, maxChildren: NO_LIMIT, nationalityRequired: false, usdConversion: true, foreignFees: false, finalTerms: false, guestTitles: false },
  tbo: { maxRooms: 6, maxAdults: 6, maxChildren: 4, nationalityRequired: true, usdConversion: false, foreignFees: true, finalTerms: true, guestTitles: true },
};
const TITLE_TEXT: Record<GuestTitle, string> = { MR: "Mr", MRS: "Mrs", MS: "Ms" };

const money = z.object({ minor: z.number().int().safe(), currency: z.string().regex(/^[A-Z]{3}$/) });
const occupancy = z.object({ adults: z.number().int(), childrenAges: z.array(z.number().int()) });
const rateOffer = z.object({
  offerId: z.string().min(1).max(200),
  supplierId: z.string(),
  environment: z.enum(["test", "production"]),
  hotelId: z.string().min(1).max(100),
  ratePlanName: z.string().max(300).optional(),
  rooms: z.array(z.object({ occupancyIndex: z.number().int(), supplierRoomCode: z.string().max(200), roomName: z.string().max(300) })).min(1),
  board: z.string().max(20).optional(),
  total: money,
  payAtHotel: z.array(money).optional(),
  paymentModel: z.string(),
  cancellation: z.object({ refundable: z.boolean(), penalties: z.array(z.object({ from: z.string().max(40), amount: money })) }),
  checkIn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  checkOut: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  occupancy: z.array(occupancy),
});
// What only TBO's offers are read for.
const tboOffer = rateOffer.extend({
  rooms: z.array(z.object({ occupancyIndex: z.number().int(), supplierRoomCode: z.string().max(300), roomName: z.string().max(300) })).min(1),
  // `text`: a cancellation rule the layer could not turn into an amount.
  cancellation: rateOffer.shape.cancellation.extend({ text: z.string().optional() }),
  // TBO: what is included, promotions, supplements, rate conditions, as plain text. Never cut:
  // an answer beyond these limits does not read at all.
  remarks: z.array(z.string().max(50_000)).max(500).optional(),
});
type RateOffer = z.infer<typeof rateOffer> & Partial<Pick<z.infer<typeof tboOffer>, "remarks">> & { cancellation: { text?: string } };
const searchAnswer = z.object({ offers: z.array(z.unknown()) });
const quoteAnswer = z.object({
  quoteId: z.string().min(1).max(100),
  environment: z.enum(["test", "production"]),
  offer: z.unknown(),
  priceChanged: z.boolean(),
  cancellationChanged: z.boolean(),
});
const bookingAnswer = z.object({
  clientReference: z.string(),
  environment: z.enum(["test", "production"]),
  status: z.enum(["PENDING", "CONFIRMED", "ON_REQUEST", "FAILED", "UNKNOWN", "NEEDS_REVIEW", "CANCELLED"]),
  booked: z.boolean(),
  supplierBookingRef: z.string().max(100).optional(),
  hotelConfirmationNumber: z.string().max(100).optional(),
  reviewReason: z.string().optional(),
  cancelOutcomeUnknown: z.boolean().optional(),
  holder: z.object({ firstName: z.string(), lastName: z.string() }).optional(),
  guests: z.array(z.array(z.object({ firstName: z.string(), lastName: z.string() }))).optional(),
});
type BookingAnswer = z.infer<typeof bookingAnswer>;
const errorAnswer = z.object({ error: z.string() });

// The book token: the layer's quote and the total it quoted, in the layer's own currency (the
// layer refuses a booking above the approved total). Server-side only, like every token.
const bookToken = z.object({ q: z.string().min(1).max(100), m: z.number().int().nonnegative().safe(), c: z.string().regex(/^[A-Z]{3}$/) }).strict();

const BOARD_TEXT: Record<string, string> = {
  RO: "Room only",
  BB: "Breakfast included",
  HB: "Half board",
  FB: "Full board",
  AI: "All inclusive",
  UAI: "All inclusive",
};

// The approved links of these properties: our property id → the layer's hotel id.
export type HotelLinks = (propertyIds: string[]) => Promise<Map<string, string>>;

export async function approvedLinks(supplier: LayerSupplierId, propertyIds: string[]): Promise<Map<string, string>> {
  if (propertyIds.length === 0) return new Map();
  const rows = await db.supplierHotelMap.findMany({
    where: { supplier, status: "APPROVED", propertyId: { in: propertyIds } },
    select: { propertyId: true, layerHotelId: true },
  });
  return new Map(rows.map((row) => [row.propertyId, row.layerHotelId]));
}

// The supplier's own name inside its texts is never shown to agents (owner decision 2026-11-23).
// Only the name goes, never the words next to it ("TBO-Non-Refundable" keeps its condition) and
// never other words with those letters ("outbound"). Addresses go as a whole, word by word: no
// pattern repeats over the whole text, because these texts can be very long.
const OWN_NAME = /(?<![a-z])(?:my)?tbo(?:[\s_-]{0,5}holidays?|technology|h|s)?(?![a-z])/gi;
const COMPANY = /(?<![a-z])(?:travel[\s_-]{0,5}boutique(?:[\s_-]{0,5}online)?|tek[\s_-]{0,5}travels?)(?![a-z])/gi;
const OWN_ADDRESS = /(?:(?<![a-z])(?:my)?tbo|travel-?boutique|tek-?travel)[a-z0-9-]{0,60}\.(?:com|net|org|in|co|ae|io)(?![a-z])/i;
function withoutOwnName(text: string): string {
  return text
    .replace(/[^\s,;()"'<>]+/g, (word) => (word.length <= 300 && OWN_ADDRESS.test(word) ? `the supplier${/[.:!?]$/.exec(word)?.[0] ?? ""}` : word))
    .replace(COMPANY, "the supplier")
    .replace(OWN_NAME, "the supplier");
}

function knownCurrency(currency: string): boolean {
  try {
    currencyExponent(currency);
    return true;
  } catch {
    return false;
  }
}

// The whole total over the rooms, to the cent: evenly, the odd cents on the first rooms.
function splitEvenly(total: Money, rooms: number): Money[] {
  const each = Math.floor(total.minor / rooms);
  const odd = total.minor - each * rooms;
  return Array.from({ length: rooms }, (_, i) => ({ minor: each + (i < odd ? 1 : 0), currency: total.currency }));
}

function errorCode(answer: LayerAnswer): string | null {
  const parsed = errorAnswer.safeParse(answer.data);
  return parsed.success ? parsed.data.error : null;
}

// A read (search, quote, booking lookup) that did not answer 2xx.
function readFailure(answer: LayerAnswer, what: string): SupplierError {
  if (answer.status === 401 || answer.status === 403) return new SupplierAuthError(`The supplier layer refused the API key (HTTP ${answer.status})`, answer.status);
  if (answer.status >= 500 || answer.status < 200 || (answer.status >= 300 && answer.status < 400)) {
    return new SupplierUnavailable(`Supplier layer ${what} failed (HTTP ${answer.status})`, answer.status);
  }
  return new SupplierRequestRejected(`Supplier layer refused ${what} (HTTP ${answer.status}${errorCode(answer) ? ` ${errorCode(answer)}` : ""})`, answer.status);
}

function nightsBetween(checkin: string, checkout: string): number {
  return Math.round((Date.parse(`${checkout}T00:00:00Z`) - Date.parse(`${checkin}T00:00:00Z`)) / 86_400_000);
}

function opaqueId(prefix: string, value: string): string {
  return `${prefix}${createHash("sha256").update(value).digest("hex").slice(0, 24)}`;
}

// The guests' nationality for the layer: the search's own, else the agency's country; nothing
// when neither is an ISO alpha-2 code.
function nationalityOf(query: AvailabilityQuery): { nationality?: string } {
  const iso = (value: string | undefined) => (value && /^[A-Z]{2}$/.test(value) ? value : undefined);
  const nationality = iso(query.nationality) ?? iso(query.countryCode);
  return nationality ? { nationality } : {};
}

export class SupplierLayer implements SupplierAdapter, BookingSupplier {
  readonly supplier: LayerSupplierId;
  private readonly rules: Rules;
  private readonly links: HotelLinks;
  private readonly env: Env;

  constructor(supplier: LayerSupplierId, options: { links?: HotelLinks; env?: Env } = {}) {
    this.supplier = supplier;
    this.rules = RULES[supplier];
    this.links = options.links ?? ((propertyIds) => approvedLinks(supplier, propertyIds));
    this.env = options.env ?? process.env;
  }

  private get environment(): LayerEnvironment {
    return layerEnvironment(this.env);
  }

  private request(call: Omit<LayerRequest, "supplier">): Promise<LayerAnswer> {
    return layerRequest({ supplier: this.supplier, ...call }, this.env);
  }

  private fx(): FxRule | null {
    return this.rules.usdConversion ? readFxRule(this.env) : null;
  }

  private get offerShape() {
    return this.supplier === "tbo" ? tboOffer : rateOffer;
  }

  private roomsAllowed(rooms: Occupancy[]): boolean {
    const { maxRooms, maxAdults, maxChildren } = this.rules;
    return rooms.length >= 1 && rooms.length <= maxRooms && rooms.every((room) => room.adults <= maxAdults && room.childAges.length <= maxChildren);
  }

  // USD as it is; the one staging currency converted; anything else null (the offer is dropped).
  private usd(amount: Money, fx: FxRule | null): Money | null {
    if (amount.currency === USD) return amount.minor >= 0 ? amount : null;
    if (!fx || amount.currency !== fx.currency) return null;
    const minor = convertToUsdMinor(amount.minor, fx, this.env);
    return minor === null ? null : { minor, currency: USD };
  }

  // One layer offer as the platform's Offer, or null when it cannot be sold as priced here.
  private toOffer(raw: RateOffer, propertyId: string, rooms: AvailabilityQuery["occupancies"], fx: FxRule | null): Offer | null {
    if (raw.supplierId !== this.supplier || raw.environment !== this.environment || raw.paymentModel !== "PREPAID") return null;
    // Exactly the rooms asked, in their order. Our model books one kind of room per booking, so
    // an offer that mixes room types is not sold.
    const [room] = raw.rooms;
    if (!room || !this.roomsAllowed(rooms) || raw.rooms.length !== rooms.length || raw.occupancy.length !== rooms.length) return null;
    if (rooms.some((asked, i) => raw.occupancy[i]!.adults !== asked.adults || raw.occupancy[i]!.childrenAges.join(",") !== asked.childAges.join(","))) return null;
    const plainName = (text: string) => text.trim().toLowerCase();
    if (raw.rooms.some((other) => plainName(other.roomName) !== plainName(room.roomName))) return null;
    const nights = nightsBetween(raw.checkIn, raw.checkOut);
    if (!Number.isInteger(nights) || nights < 1) return null;

    const total = this.usd(raw.total, fx);
    if (!total) return null;
    const dueAtProperty: DueAtProperty[] = [];
    for (const fee of raw.payAtHotel ?? []) {
      if (this.rules.foreignFees) {
        if (fee.minor < 0 || !knownCurrency(fee.currency)) return null; // a fee we cannot show: not sold
        dueAtProperty.push({ kind: "mandatory_fee", amount: fee, localAmount: null });
        continue;
      }
      const amount = this.usd(fee, fx);
      if (!amount) return null;
      dueAtProperty.push({ kind: "mandatory_fee", amount, localAmount: fee.currency === USD ? null : fee });
    }
    const dueSum = dueAtProperty.reduce((sum, fee) => sum + fee.amount.minor, 0);
    if (!Number.isSafeInteger(dueSum)) return null;
    // One total only when every fee is in one currency (amounts of two are never added).
    const feeCurrency = dueAtProperty[0]?.amount.currency;
    const dueAtPropertyTotal = feeCurrency && dueAtProperty.every((fee) => fee.amount.currency === feeCurrency) ? { minor: dueSum, currency: feeCurrency } : null;

    // "From this moment on, cancelling costs X" → a window from that moment to the next one;
    // the last ends at midnight UTC of check-in (after that the stay counts as started). The
    // supplier's own date and offset are kept as given.
    // TBO: a non-refundable rate with no charge listed comes with one "from 1970": a stand-in
    // date, not a term to show. "Non-refundable" already says it all.
    const listed = this.rules.finalTerms && !raw.cancellation.refundable ? raw.cancellation.penalties.filter((p) => !(Date.parse(p.from) < Date.parse("2000-01-01T00:00:00Z"))) : raw.cancellation.penalties;
    // TBO: sold only when the listed terms are the whole truth, because the refund is worked out
    // from them. Not when a rule did not read, when a refundable rate lists no charge at all, or
    // when a rate that is no longer refundable lists a charge below the full price (we would show
    // one amount and charge another).
    if (this.rules.finalTerms) {
      const { refundable, text } = raw.cancellation;
      if (refundable && (listed.length === 0 || text)) return null;
      if (!refundable && listed.some((p) => p.amount.minor < raw.total.minor)) return null;
    }
    const sorted = [...listed].sort((a, b) => Date.parse(a.from) - Date.parse(b.from));
    if (sorted.some((p) => !Number.isFinite(Date.parse(p.from)))) return null;
    const checkinEnd = `${raw.checkIn}T00:00:00Z`;
    const cancelPenalties: CancelPenalty[] = [];
    for (const [i, penalty] of sorted.entries()) {
      const amount = this.usd(penalty.amount, fx);
      if (!amount) return null;
      const next = sorted[i + 1]?.from ?? checkinEnd;
      cancelPenalties.push({ start: penalty.from, end: Date.parse(next) > Date.parse(penalty.from) ? next : penalty.from, amount: { minor: Math.min(amount.minor, total.minor), currency: USD }, nights: null, percent: null });
    }

    const price: PriceBreakdown = {
      total,
      lines: [{ kind: "room_rate", amount: total }],
      dueAtProperty,
      dueAtPropertyTotal,
      nights,
    };
    // The fees are for the whole stay: with several rooms they stay on the whole price only.
    const roomPrices: PriceBreakdown[] =
      rooms.length === 1 ? [price] : splitEvenly(total, rooms.length).map((share) => ({ total: share, lines: [{ kind: "room_rate", amount: share }], dueAtProperty: [], dueAtPropertyTotal: null, nights }));
    const board = raw.board ? BOARD_TEXT[raw.board.toUpperCase()] : undefined;
    const roomName = this.ownText(this.supplier === "tbo" ? room.roomName.replace(/,(?=[^\s\d]|\d{1,2} )/g, ", ") : room.roomName).trim().slice(0, 300) || "Room";
    return {
      propertyId,
      roomId: SAFE_ROOM_ID.test(room.supplierRoomCode) ? room.supplierRoomCode : opaqueId("r", room.supplierRoomCode),
      roomName,
      rateId: opaqueId("h", raw.offerId),
      refundable: raw.cancellation.refundable,
      bedGroups: [{ id: "1", description: "Bed type as assigned by the hotel", priceCheckToken: raw.offerId }],
      cancelPenalties,
      nonrefundableDateRanges: [],
      amenities: board ? [board] : [],
      price,
      roomPrices,
      supplier: this.supplier,
    };
  }

  private ownText(text: string): string {
    return this.supplier === "tbo" ? withoutOwnName(text) : text;
  }

  async searchAvailability(query: AvailabilityQuery, context: SupplierContext = {}): Promise<PropertyOffers[]> {
    if (!this.roomsAllowed(query.occupancies)) return []; // more rooms or guests than this supplier takes
    const nationality = nationalityOf(query);
    if (this.rules.nationalityRequired && !nationality.nationality) return [];
    const links = await this.links(query.propertyIds);
    if (links.size === 0) return [];
    const fx = this.fx();
    const propertyOf = new Map<string, string>();
    for (const [propertyId, layerId] of links) if (!propertyOf.has(layerId)) propertyOf.set(layerId, propertyId);
    const answer = await this.request({
      method: "POST",
      path: "/v1/search",
      body: {
        checkIn: query.checkin,
        checkOut: query.checkout,
        rooms: query.occupancies.map((room) => ({ adults: room.adults, childrenAges: room.childAges })),
        hotelIds: [...propertyOf.keys()],
        currency: USD,
        // The guests' nationality (both suppliers price by source market); the agency's country
        // when the search has none.
        ...nationality,
        suppliers: [this.supplier],
      },
      timeoutMs: SEARCH_TIMEOUT_MS,
      changesState: false,
      logRef: context.logRef,
    });
    if (answer.status !== 200) throw readFailure(answer, "the search");
    const parsed = searchAnswer.safeParse(answer.data);
    if (!parsed.success) throw new SupplierUnavailable("Supplier layer search answer could not be read");
    const byProperty = new Map<string, Offer[]>();
    for (const item of parsed.data.offers) {
      // One offer that does not read is dropped, not the whole search.
      const offer = this.offerShape.safeParse(item);
      if (!offer.success) continue;
      const propertyId = propertyOf.get(offer.data.hotelId);
      if (!propertyId) continue; // a hotel we did not ask for
      const mapped = this.toOffer(offer.data, propertyId, query.occupancies, fx);
      if (mapped) byProperty.set(propertyId, [...(byProperty.get(propertyId) ?? []), mapped]);
    }
    return [...byProperty].map(([propertyId, offers]) => ({ propertyId, offers }));
  }

  async priceCheck(ref: PriceCheckRef): Promise<PriceCheckResult> {
    if (!this.roomsAllowed(ref.occupancies) || ref.token.length < 1 || ref.token.length > 200 || /[\u0000-\u001f\u007f]/.test(ref.token)) return { status: "sold_out" };
    const fx = this.fx();
    const answer = await this.request({ method: "POST", path: "/v1/quotes", body: { offerId: ref.token }, timeoutMs: QUOTE_TIMEOUT_MS, changesState: false });
    // The rate is gone (409 SOLD_OUT) or the offer is older than the layer keeps it (410).
    if (answer.status === 409 || answer.status === 410) return { status: "sold_out" };
    if (answer.status !== 200) throw readFailure(answer, "the price check");
    const parsed = quoteAnswer.safeParse(answer.data);
    const quotedOffer = parsed.success ? this.offerShape.safeParse(parsed.data.offer) : null;
    if (!parsed.success || !quotedOffer?.success) throw new SupplierUnavailable("Supplier layer quote could not be read");
    const quote = { ...parsed.data, offer: quotedOffer.data as RateOffer };
    // Another environment, another offer, or new cancellation terms: never booked as shown. The
    // agent searches again and sees the current terms (the stored terms would be out of date).
    if (quote.environment !== this.environment || quote.offer.offerId !== ref.token) return { status: "sold_out" };
    if (quote.cancellationChanged && !this.rules.finalTerms) return { status: "sold_out" };
    const offer = this.toOffer(quote.offer, ref.propertyId, ref.occupancies, fx);
    if (!offer) return { status: "sold_out" };
    const token = Buffer.from(JSON.stringify({ q: quote.quoteId, m: quote.offer.total.minor, c: quote.offer.total.currency })).toString("base64url");
    const checked = { status: quote.priceChanged ? "price_changed" : "available", price: offer.price, roomPrices: offer.roomPrices, bookToken: token } as const;
    if (!this.rules.finalTerms) return checked;
    // TBO moves a cent between its search and its price check, and the layer then says the terms
    // changed. So the terms are compared here with the ones the agent was shown (terms.ts): the
    // same dates and shares go on, with the final amounts and texts handed over to be shown.
    const { refundable, cancelPenalties } = offer;
    const same = ref.shownTerms ? sameTerms(ref.shownTerms, { refundable, cancelPenalties, totalMinor: offer.price.total.minor }) : !quote.cancellationChanged;
    if (!same) return { status: "sold_out" };
    return { ...checked, terms: { refundable, cancelPenalties, remarks: (quote.offer.remarks ?? []).map((line) => this.ownText(line)) } };
  }

  // One room's guests as the layer wants them, adults first. Throws before anything is sent when
  // something this supplier needs is missing: it is never filled in here.
  private layerGuests(room: BookInput["rooms"][number]): Record<string, unknown>[] {
    const adults = room.adults ?? 0;
    const childAges = room.childAges ?? [];
    const guests = room.guests ?? [];
    if (adults < 1 || guests.length !== adults + childAges.length) throw new SupplierNotSent("Every guest of the room is needed");
    return guests.map((guest, i) => {
      if (this.rules.guestTitles) {
        if (!guest.title) throw new SupplierNotSent("Every guest needs a title");
        if (!fitsShortName(guest.givenName) || !fitsShortName(guest.familyName)) throw new SupplierNotSent("A guest name does not fit the supplier's rule");
      }
      return {
        ...(this.rules.guestTitles && guest.title ? { title: TITLE_TEXT[guest.title] } : {}),
        firstName: guest.givenName,
        lastName: guest.familyName,
        ...(i < adults ? { type: "ADULT" } : { type: "CHILD", age: childAges[i - adults] }),
      };
    });
  }

  async book(input: BookInput): Promise<BookResult> {
    const reference = input.affiliateReferenceId;
    if (!CLIENT_REFERENCE.test(reference)) throw new SupplierNotSent("The booking reference does not fit the supplier layer's rule");
    let token: z.infer<typeof bookToken>;
    try {
      token = bookToken.parse(JSON.parse(Buffer.from(input.bookToken, "base64url").toString("utf8")));
    } catch {
      throw new SupplierNotSent("The book token could not be read");
    }
    if (!this.roomsAllowed(input.rooms.map((room) => ({ adults: room.adults ?? 0, childAges: room.childAges ?? [] })))) throw new SupplierNotSent("This supplier does not take these rooms in one booking");
    const guests = input.rooms.map((room) => this.layerGuests(room));
    const body = {
      clientReference: reference,
      quoteId: token.q,
      approvedTotal: { minor: token.m, currency: token.c },
      holder: { firstName: input.lead.givenName, lastName: input.lead.familyName, email: input.lead.email, phone: `+${input.lead.phone.countryCode} ${input.lead.phone.number}` },
      guests,
      payment: { type: "AGENCY_CREDIT" },
      ...(input.specialRequest ? { specialRequests: input.specialRequest } : {}),
    };
    const answer = await this.request({ method: "POST", path: "/v1/bookings", body, timeoutMs: BOOK_TIMEOUT_MS, changesState: true, affiliateReferenceId: reference });
    if (answer.status === 200 || answer.status === 201) {
      const parsed = bookingAnswer.safeParse(answer.data);
      if (!parsed.success || parsed.data.clientReference.toUpperCase() !== reference) throw new SupplierOutcomeUnknown("Supplier layer booking answer could not be read");
      const booking = parsed.data;
      // Not booked, for certain (the layer says so: safe to book again with a new quote).
      if (!booking.booked && booking.status === "FAILED") throw new SupplierRequestRejected("The supplier did not book it");
      // Booked, or the layer has it and is still finding out: the status is read next.
      return { itineraryId: booking.supplierBookingRef ?? reference, links: {} };
    }
    // Refused before the layer stored anything: nothing was booked.
    const code = errorCode(answer);
    if (answer.status === 401 || answer.status === 403) throw new SupplierAuthError(`The supplier layer refused the API key (HTTP ${answer.status})`, answer.status);
    if (answer.status === 400 || answer.status === 413 || answer.status === 415) throw new SupplierRequestRejected(`Supplier layer refused the booking (HTTP ${answer.status}${code ? ` ${code}` : ""})`, answer.status);
    if ((answer.status === 410 && code === "QUOTE_EXPIRED") || (answer.status === 409 && (code === "QUOTE_ALREADY_USED" || code === "PRICE_CHANGED"))) {
      throw new SupplierRequestRejected(`Supplier layer refused the booking (HTTP ${answer.status} ${code})`, answer.status);
    }
    // Anything else may mean a booking exists (REFERENCE_REUSED: this reference already has one).
    throw new SupplierOutcomeUnknown(`Supplier layer booking: no clear answer (HTTP ${answer.status}${code ? ` ${code}` : ""})`, answer.status);
  }

  private toItinerary(booking: BookingAnswer): RetrievedItinerary {
    const reference = booking.clientReference.toUpperCase();
    const status: SupplierRoomStatus =
      booking.environment !== this.environment
        ? "other" // a booking on the other side of the supplier: an admin looks at it
        : booking.status === "CONFIRMED"
          ? "booked"
          : booking.status === "ON_REQUEST" || booking.status === "UNKNOWN" || booking.status === "PENDING"
            ? "pending"
            : // FAILED: not booked (the layer says it is safe to book again); CANCELLED: cancelled.
              booking.status === "FAILED" || booking.status === "CANCELLED"
              ? "cancelled"
              : "other"; // NEEDS_REVIEW: a person must check with the supplier
    // The layer keeps one booking for all its rooms: one status, one cancellation. Several rooms
    // become one entry each, with an id that never changes and the room's own main guest.
    const several = this.rules.maxRooms > 1 && (booking.guests?.length ?? 1) > 1;
    const mainGuests = several ? booking.guests!.map((guests) => guests[0]) : [booking.guests?.[0]?.[0] ?? booking.holder];
    return {
      itineraryId: booking.supplierBookingRef ?? reference,
      ...(status === "booked" && booking.reviewReason ? { reviewNeeded: true } : {}),
      rooms: mainGuests.map((guest, i) => ({
        id: several ? `${reference}-${i + 1}` : (booking.supplierBookingRef ?? reference),
        status,
        hotelConfirmationId: booking.hotelConfirmationNumber ?? null,
        cancelLink: status === "booked" ? reference : null,
        givenName: guest?.firstName ?? null,
        familyName: guest?.lastName ?? null,
      })),
    };
  }

  async findByAffiliateReference(ref: { affiliateReferenceId: string; email: string }): Promise<RetrievedItinerary | null> {
    const reference = ref.affiliateReferenceId;
    if (!CLIENT_REFERENCE.test(reference)) throw new SupplierNotSent("The booking reference does not fit the supplier layer's rule");
    const answer = await this.request({ method: "GET", path: `/v1/bookings/${reference}`, timeoutMs: READ_TIMEOUT_MS, changesState: false, affiliateReferenceId: reference });
    if (answer.status === 404) return null;
    if (answer.status !== 200) throw readFailure(answer, "the booking lookup");
    const parsed = bookingAnswer.safeParse(answer.data);
    if (!parsed.success || parsed.data.clientReference.toUpperCase() !== reference) throw new SupplierUnavailable("Supplier layer booking answer could not be read");
    return this.toItinerary(parsed.data);
  }

  // The layer gives no retrieve links: every look goes by our reference (findByAffiliateReference).
  async retrieve(): Promise<RetrievedItinerary> {
    throw new SupplierRequestRejected("The supplier layer has no retrieve links");
  }

  // The cancel link of a layer booking is its reference (set by toItinerary, kept server-side).
  async cancelRoom(cancelLink: string): Promise<void> {
    if (!CLIENT_REFERENCE.test(cancelLink)) throw new SupplierNotSent("The cancel link does not fit the supplier layer's rule");
    const answer = await this.request({ method: "POST", path: `/v1/bookings/${cancelLink}/cancel`, timeoutMs: CANCEL_TIMEOUT_MS, changesState: true, affiliateReferenceId: cancelLink });
    if (answer.status === 200) {
      const parsed = bookingAnswer.safeParse(answer.data);
      if (parsed.success && parsed.data.status === "CANCELLED" && parsed.data.clientReference.toUpperCase() === cancelLink) return;
      // NEEDS_REVIEW with cancelOutcomeUnknown, or an answer that does not read: the check finds out.
      throw new SupplierOutcomeUnknown("Supplier layer cancel: no clear answer");
    }
    const code = errorCode(answer);
    if (answer.status === 401 || answer.status === 403) throw new SupplierAuthError(`The supplier layer refused the API key (HTTP ${answer.status})`, answer.status);
    // Definitely not cancelled: refused, still active at the supplier, not possible by API, no
    // such booking, or a request the layer did not take.
    if (answer.status === 400 || answer.status === 404 || (answer.status === 409 && (code === "CANCEL_REFUSED" || code === "CANCEL_NOT_DONE" || code === "NOT_SUPPORTED"))) {
      throw new SupplierRequestRejected(`Supplier layer did not cancel (HTTP ${answer.status}${code ? ` ${code}` : ""})`, answer.status);
    }
    // Several rooms share one cancellation: after the first room's, the others' answer is "not
    // cancellable". Done only when the layer shows the booking cancelled; anything else is unclear.
    if (this.rules.maxRooms > 1 && answer.status === 409 && code === "NOT_CANCELLABLE") {
      const now = await this.findByAffiliateReference({ affiliateReferenceId: cancelLink, email: "" }).catch(() => null);
      if (now && now.rooms.length > 0 && now.rooms.every((room) => room.status === "cancelled")) return;
    }
    // NOT_CANCELLABLE (it may already be cancelled), 5xx, anything else: the check reads it.
    throw new SupplierOutcomeUnknown(`Supplier layer cancel: no clear answer (HTTP ${answer.status}${code ? ` ${code}` : ""})`, answer.status);
  }
}
