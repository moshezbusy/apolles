import { afterEach, describe, expect, it, vi } from "vitest";
import { ExpediaAdapter } from "./expedia/adapter";
import { ExpediaContentSource } from "./expedia/content";
import { FakeContentSource, FakeSupplierAdapter } from "./fake";
import { SupplierLayer } from "./hotelbeds-layer/adapter";
import { bookingSupplier, contentSource, isDemoSupplier, searchSuppliers, supplierAdapter } from "./index";
import { MultiSupplierAdapter } from "./multi";
import type { SupplierAdapter } from "./types";

const fake = (): SupplierAdapter => new FakeSupplierAdapter();

describe("supplier factory", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("uses Expedia unless the fake supplier is asked for", () => {
    vi.stubEnv("SUPPLIER_MODE", "");
    expect(supplierAdapter()).toBeInstanceOf(ExpediaAdapter);
    expect(contentSource()).toBeInstanceOf(ExpediaContentSource);
    expect(isDemoSupplier()).toBe(false);
  });

  it("the fake supplier works in development and tests", () => {
    vi.stubEnv("SUPPLIER_MODE", "fake");
    vi.stubEnv("APP_ENV", "");
    vi.stubEnv("NODE_ENV", "development");
    expect(supplierAdapter()).toBeInstanceOf(FakeSupplierAdapter);
    expect(contentSource()).toBeInstanceOf(FakeContentSource);
  });

  it("the fake supplier also runs on staging (demo data until Expedia test keys arrive)", () => {
    vi.stubEnv("SUPPLIER_MODE", "fake");
    vi.stubEnv("APP_ENV", "staging");
    vi.stubEnv("NODE_ENV", "production");
    expect(supplierAdapter()).toBeInstanceOf(FakeSupplierAdapter);
    expect(isDemoSupplier()).toBe(true);
  });

  it.each([
    ["production", "production"],
    ["production", "development"],
    ["", "production"],
  ])("the fake supplier is refused with APP_ENV=%s, NODE_ENV=%s", (appEnv, nodeEnv) => {
    vi.stubEnv("SUPPLIER_MODE", "fake");
    vi.stubEnv("APP_ENV", appEnv);
    vi.stubEnv("NODE_ENV", nodeEnv);
    expect(() => supplierAdapter()).toThrow(/fake supplier/);
    expect(() => contentSource()).toThrow(/fake supplier/);
    expect(() => isDemoSupplier()).toThrow(/fake supplier/);
  });

  it("an unknown mode is refused", () => {
    vi.stubEnv("SUPPLIER_MODE", "tbo");
    expect(() => supplierAdapter()).toThrow(/SUPPLIER_MODE/);
  });

  it("SUPPLIERS adds Hotelbeds to the search; unset, nothing changes; a Hotelbeds booking always goes to the supplier layer", () => {
    vi.stubEnv("SUPPLIER_MODE", "");
    vi.stubEnv("SUPPLIERS", "");
    expect(supplierAdapter()).toBeInstanceOf(ExpediaAdapter);
    expect(bookingSupplier("hotelbeds")).toBeInstanceOf(SupplierLayer); // a booking made before still finishes
    vi.stubEnv("SUPPLIERS", "expedia,hotelbeds");
    expect(supplierAdapter()).toBeInstanceOf(MultiSupplierAdapter);
    expect(bookingSupplier()).not.toBeInstanceOf(SupplierLayer);
    expect(bookingSupplier("expedia")).not.toBeInstanceOf(SupplierLayer);
    vi.stubEnv("SUPPLIERS", "fake,hotelbeds");
    vi.stubEnv("APP_ENV", "staging");
    vi.stubEnv("NODE_ENV", "production");
    expect(supplierAdapter()).toBeInstanceOf(MultiSupplierAdapter);
    expect(bookingSupplier()).toBeInstanceOf(FakeSupplierAdapter);
    expect(isDemoSupplier()).toBe(true);
    vi.stubEnv("APP_ENV", "production");
    expect(() => supplierAdapter()).toThrow(/fake supplier/);
  });

  it("SUPPLIERS adds TBO next to Hotelbeds; a TBO booking always goes to TBO at the supplier layer, never to the main supplier", () => {
    vi.stubEnv("SUPPLIER_MODE", "");
    vi.stubEnv("SUPPLIERS", "");
    vi.stubEnv("APP_ENV", "staging");
    for (const id of ["hotelbeds", "tbo"] as const) {
      const supplier = bookingSupplier(id);
      expect(supplier).toBeInstanceOf(SupplierLayer);
      expect((supplier as SupplierLayer).supplier).toBe(id);
    }
    expect(searchSuppliers().map((s) => s.id)).toEqual(["expedia"]);
    vi.stubEnv("SUPPLIERS", "fake,hotelbeds,tbo");
    expect(searchSuppliers().map((s) => s.id)).toEqual(["expedia", "hotelbeds", "tbo"]);
    expect(searchSuppliers().slice(1).map((s) => (s.adapter as SupplierLayer).supplier)).toEqual(["hotelbeds", "tbo"]);
    expect(supplierAdapter()).toBeInstanceOf(MultiSupplierAdapter);
  });

  it("SUPPLIERS and SUPPLIER_MODE must agree on the main supplier, and SUPPLIERS must read", () => {
    vi.stubEnv("SUPPLIER_MODE", "fake");
    vi.stubEnv("SUPPLIERS", "expedia,hotelbeds");
    expect(() => supplierAdapter()).toThrow(/different main suppliers/);
    vi.stubEnv("SUPPLIER_MODE", "");
    vi.stubEnv("SUPPLIERS", "hotelbeds");
    expect(() => supplierAdapter()).toThrow(/SUPPLIERS/);
  });
});

describe("FakeSupplierAdapter", () => {
  const query = { propertyIds: ["101", "102"], checkin: "2027-04-10", checkout: "2027-04-12", occupancies: [{ adults: 2, childAges: [] }], countryCode: "IL" };

  it("gives every asked hotel the same offers each time: refundable, non-refundable, two bed types, fees at the property", async () => {
    const a = await fake().searchAvailability(query, {});
    const b = await fake().searchAvailability(query, {});
    expect(a).toEqual(b);
    expect(a.map((p) => p.propertyId)).toEqual(["101", "102"]);
    const offers = a[0]!.offers;
    expect(offers.some((o) => o.refundable)).toBe(true);
    expect(offers.some((o) => !o.refundable)).toBe(true);
    expect(offers.some((o) => o.bedGroups.length > 1)).toBe(true);
    expect(offers.some((o) => o.price.dueAtProperty.length > 0)).toBe(true);
    for (const o of offers) {
      expect(o.price.nights).toBe(2);
      expect(o.price.total.currency).toBe("USD");
      const sum = o.price.lines.reduce((s, l) => s + l.amount.minor, 0);
      expect(sum).toBe(o.price.total.minor); // the lines add up to the total
    }
  });

  it("price check rebuilds the searched price from the token, and booking returns an itinerary", async () => {
    const [hotel] = await fake().searchAvailability(query, {});
    const offer = hotel!.offers[1]!;
    const checked = await fake().priceCheck({ propertyId: "101", roomId: offer.roomId, rateId: offer.rateId, token: offer.bedGroups[0]!.priceCheckToken, occupancies: query.occupancies }, {});
    expect(checked).toMatchObject({ status: "available", price: offer.price });
    if (checked.status === "sold_out") throw new Error("unexpected");
    const booked = await new FakeSupplierAdapter().book({ bookToken: checked.bookToken, affiliateReferenceId: "APL-X", lead: { givenName: "A", familyName: "B", email: "a@b.c", phone: { countryCode: "972", number: "501234567" } }, rooms: [{ givenName: "A", familyName: "B" }] });
    expect(booked.itineraryId).toBe("FAKE-APL-X");
    expect(await fake().priceCheck({ propertyId: "999", roomId: "r", rateId: "x", token: offer.bedGroups[0]!.priceCheckToken, occupancies: query.occupancies }, {})).toEqual({ status: "sold_out" });
  });
});
