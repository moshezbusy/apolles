import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Money } from "@/lib/supplier-money";
import type { PriceBreakdown } from "@/server/supplier/types";
import { CancellationPolicy, PriceDetails } from "./hotel-info";

const price: PriceBreakdown = {
  total: { minor: 46_000, currency: "USD" },
  lines: [
    { kind: "room_rate", amount: { minor: 40_000, currency: "USD" } },
    { kind: "taxes_and_fees", amount: { minor: 6_000, currency: "USD" } },
  ],
  dueAtProperty: [],
  dueAtPropertyTotal: null,
  nights: 2,
};

// Apolles' service charge (plan 2026-12-25): its own line, the hotel's price untouched.
describe("PriceDetails", () => {
  it("with a service charge: the total includes it, the hotel's price and the charge are on lines of their own", () => {
    const html = renderToStaticMarkup(<PriceDetails price={price} stay="2 nights, 2 adults" serviceChargeMinor={4_600} />);
    expect(html).toContain("USD 506.00");
    expect(html).toMatch(/data-supplier-total.*?<dd[^>]*>USD 460\.00/);
    expect(html).toMatch(/Affiliate service charge \(by Apolles\)/);
    expect(html).toMatch(/data-service-charge.*?<dd[^>]*>USD 46\.00/);
  });

  it("without one it looks as before: no charge line", () => {
    const html = renderToStaticMarkup(<PriceDetails price={price} stay="2 nights, 2 adults" />);
    expect(html).toContain("USD 460.00");
    expect(html).not.toContain("Apolles");
    expect(html).not.toContain("data-service-charge");
  });

  it("the cancellation policy says the charge is kept in the same share as the hotel's price; nothing without one", () => {
    const policy = (serviceCharge?: Money) =>
      renderToStaticMarkup(
        serviceCharge ? (
          <CancellationPolicy refundable penalties={[]} nonrefundableDateRanges={[]} serviceCharge={serviceCharge} />
        ) : (
          <CancellationPolicy refundable penalties={[]} nonrefundableDateRanges={[]} />
        ),
      );
    expect(policy({ minor: 4_600, currency: "USD" })).toMatch(/affiliate service charge \(by Apolles\) of USD 46\.00 is refunded in the same share/);
    expect(policy({ minor: 0, currency: "USD" })).not.toContain("Apolles");
    expect(policy()).not.toContain("Apolles");
  });
});
