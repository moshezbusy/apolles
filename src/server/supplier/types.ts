import type { Money } from "@/lib/supplier-money";

// The supplier-neutral model. Only the supplier adapter (src/server/supplier/expedia/*) knows
// Expedia's field names; services and UI use these types. All money is integer minor units.

export type Occupancy = { adults: number; childAges: number[] };

export type AvailabilityQuery = {
  propertyIds: string[]; // 1 to 250
  checkin: string; // YYYY-MM-DD
  checkout: string; // YYYY-MM-DD
  occupancies: Occupancy[]; // one per room, in room order: 1 to 8 rooms (plan 10)
  countryCode: string; // the agency's country: the point of sale (TR2)
  nationality?: string; // the guests' nationality, ISO 3166-1 alpha-2 (absent: the agency's country)
};

// One line of the price breakdown (BP5 / CP1 / ER6). "Taxes and fees" is a single line: the
// sum of tax_and_service_fee, recovery_charges_and_fees and property_fee.
export type PriceLineKind = "room_rate" | "extra_person_fee" | "taxes_and_fees" | "taxes" | "discount" | "service_fee";
export type PriceLine = { kind: PriceLineKind; amount: Money };

// A charge the guest pays at the property (BP4): shown in the request currency and, when
// different, in the local (billable) currency too. TBO gives it in the hotel's currency only:
// then that is `amount` itself (never converted, never added to a USD sum).
export type DueAtProperty = {
  kind: "mandatory_fee" | "resort_fee" | "mandatory_tax";
  amount: Money; // USD, or the hotel's currency when the supplier gives no USD amount
  localAmount: Money | null; // the property's currency, when it differs
};

export type PriceBreakdown = {
  total: Money; // Expedia's inclusive total: what the agency pays now. Never recomputed.
  lines: PriceLine[]; // as given by Expedia, summed by kind
  dueAtProperty: DueAtProperty[];
  dueAtPropertyTotal: Money | null; // null also when the fees are in more than one currency
  nights: number;
};

export type CancelPenalty = {
  start: string; // ISO date-time with the property's offset, as given
  end: string;
  amount: Money | null;
  nights: number | null;
  percent: string | null; // e.g. "100%", as given
};

export type BedGroup = { id: string; description: string; priceCheckToken: string };

// Which supplier an offer or a booking belongs to. "expedia" is the main supplier: Expedia, or
// the fake supplier in its place (SUPPLIER_MODE=fake). "hotelbeds" and "tbo" come through the
// supplier layer service (src/server/supplier/hotelbeds-layer). Never shown to agents or clients.
export const SUPPLIER_IDS = ["expedia", "hotelbeds", "tbo"] as const;
export type SupplierId = (typeof SUPPLIER_IDS)[number];

export type Offer = {
  propertyId: string;
  roomId: string;
  roomName: string;
  rateId: string;
  refundable: boolean;
  bedGroups: BedGroup[];
  cancelPenalties: CancelPenalty[];
  nonrefundableDateRanges: { start: string; end: string }[];
  amenities: string[]; // what the rate includes (meal plan, perks), as the supplier names it
  price: PriceBreakdown; // the whole stay: the sum of roomPrices
  roomPrices: PriceBreakdown[]; // one per occupancy asked, in the same order
  supplier?: SupplierId; // absent: the main supplier ("expedia")
};

export type PropertyOffers = { propertyId: string; offers: Offer[] };

// What the agent was shown of a rate's cancellation terms, to compare with the final ones.
export type ShownTerms = { refundable: boolean; totalMinor: number; cancelPenalties: CancelPenalty[] };

// The final terms of the price check, when the supplier gives them there (TBO): the cancellation
// policy as it will be booked, and what must be shown before booking (what is included,
// promotions, supplements, rate conditions), as plain text lines.
export type FinalTerms = { refundable: boolean; cancelPenalties: CancelPenalty[]; remarks: string[] };

// price is the sum of roomPrices (one per occupancy checked, in the same order).
export type PriceCheckResult =
  | { status: "available" | "price_changed"; price: PriceBreakdown; roomPrices: PriceBreakdown[]; bookToken: string; terms?: FinalTerms }
  | { status: "sold_out" };

// The rate to check again, with the rooms it is for (the same occupancies as the search).
export type PriceCheckRef = { propertyId: string; roomId: string; rateId: string; token: string; occupancies: Occupancy[]; shownTerms?: ShownTerms };

// logRef: the admin search (AdminSearch.id) a call is made for; written on its supplier log rows
// (SupplierCallLog.searchRef). Never sent to the supplier. Agents' calls have none.
export type SupplierContext = { customerIp?: string; userAgent?: string; sessionId?: string; logRef?: string };

export interface SupplierAdapter {
  searchAvailability(query: AvailabilityQuery, context: SupplierContext): Promise<PropertyOffers[]>;
  priceCheck(ref: PriceCheckRef, context: SupplierContext): Promise<PriceCheckResult>;
}

// ---------- content (plan 2b) ----------
// Destinations, the hotel catalog and per-hotel content. Supplier text (descriptions, policies,
// fees) is kept exactly as given and may contain HTML: it must be rendered safely (plan 2c).

export type RegionInfo = {
  id: string;
  name: string;
  nameFull: string;
  type: "city" | "multi_city_vicinity";
  countryCode: string;
  propertyIds: string[];
};

export type Image = { url: string; caption: string | null }; // url is always https

export type RoomContent = { id: string; name: string; images: Image[]; amenities: string[]; maxOccupancy: number | null };

export type PropertyContent = {
  propertyId: string;
  name: string;
  address: { line1: string; city: string; stateProvince: string | null; postalCode: string | null; countryCode: string };
  starRating: string | null; // as given, e.g. "4.5"
  coordinates: { lat: string; lng: string } | null; // decimal strings, never floats in arithmetic
  heroImage: Image | null;
  images: Image[];
  amenities: string[];
  checkin: {
    beginTime: string | null;
    endTime: string | null;
    instructions: string | null;
    specialInstructions: string | null;
    minAge: number | null;
  };
  checkout: { time: string | null };
  fees: { mandatory: string | null; optional: string | null };
  knowBeforeYouGo: string | null;
  description: string | null;
  onsiteCurrency: string | null;
  rooms: RoomContent[];
};

// `next` is an opaque "next page" path from the supplier, followed exactly as given.
export interface ContentSource {
  listRegions(q: { countryCode: string; next?: string }): Promise<{ regions: RegionInfo[]; next: string | null }>;
  catalogLink(): Promise<{ href: string }>;
  propertyContent(ids: string[]): Promise<PropertyContent[]>;
  inactiveSince(q: { since: string; next?: string }): Promise<{ propertyIds: string[]; next: string | null }>;
}

// ---------- booking (plan 3) ----------
// 1 to 8 rooms per booking (plan 10), all of the same room type and rate. Links are the
// supplier's own hrefs (with their tokens), kept server-side and followed exactly as given.

export type Phone = { countryCode: string; number: string }; // digits only, e.g. "972", "501234567"

export type GuestTitle = "MR" | "MRS" | "MS";

export type BookInput = {
  bookToken: string; // from the latest price check
  affiliateReferenceId: string; // the Apolles reference (TR1), unique per booking
  lead: { givenName: string; familyName: string; email: string; phone: Phone };
  rooms: {
    givenName: string; // each room's main guest, in room order (TR5)
    familyName: string;
    // Every guest of the room (adults first, then children) and its occupancy: the supplier layer
    // needs them all; Expedia takes the main guest only and ignores these.
    // The title as the agent entered it (TBO asks for one; it is never guessed).
    guests?: { givenName: string; familyName: string; title?: GuestTitle }[];
    adults?: number;
    childAges?: number[];
  }[];
  specialRequest?: string; // to the hotel (on room 1), not guaranteed; never personal or payment details
};

export type SupplierLinks = { retrieve?: string; cancel?: string };

export type BookResult = { itineraryId: string; links: SupplierLinks };

export type SupplierRoomStatus = "booked" | "pending" | "cancelled" | "other";

export type RetrievedItinerary = {
  itineraryId: string;
  // The supplier asks for a person to look at this booking (the supplier layer's reviewReason,
  // e.g. its final price differs from the approved one). The booking is flagged for an admin.
  reviewNeeded?: boolean;
  rooms: {
    id: string;
    status: SupplierRoomStatus;
    hotelConfirmationId: string | null;
    cancelLink: string | null;
    givenName: string | null; // the room's main guest, as the supplier has it
    familyName: string | null;
  }[];
};

export interface BookingSupplier {
  // A definite "no" throws SupplierRequestRejected (or SupplierAuthError); an answer that is
  // not known (timeout, 5xx, network) throws SupplierOutcomeUnknown: never book again then.
  book(input: BookInput, context: SupplierContext): Promise<BookResult>;
  // null when the supplier says there is no such booking.
  findByAffiliateReference(ref: { affiliateReferenceId: string; email: string }, context: SupplierContext): Promise<RetrievedItinerary | null>;
  retrieve(links: SupplierLinks, context: SupplierContext): Promise<RetrievedItinerary>;
  cancelRoom(cancelLink: string, context: SupplierContext): Promise<void>;
}
