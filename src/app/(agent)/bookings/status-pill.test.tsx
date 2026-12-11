import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { pillGreen } from "@/components/ui";
import { BookingStatusPill } from "./status-pill";
import { QuotePill, StatusPill } from "../quotes/parts";

// Owner decision 2026-12-11 (black and neon green): "brand-soft" became pale lime, close to the
// pale yellow of "waiting" states. Done states keep their own green, so Confirmed never looks
// like Pending confirmation.
describe("status colours", () => {
  it("Confirmed is green, Pending confirmation is yellow", () => {
    const confirmed = renderToStaticMarkup(<BookingStatusPill status="CONFIRMED" />);
    const pending = renderToStaticMarkup(<BookingStatusPill status="PENDING_CONFIRMATION" />);
    expect(confirmed).toContain("bg-ok-soft text-ok");
    expect(confirmed).not.toContain("brand-soft");
    expect(pending).toContain("bg-[#fff2c7]");
  });

  it("the shared green pill uses the green, not the brand", () => {
    expect(pillGreen).toContain("bg-ok-soft text-ok");
  });

  it("a booked quote is green", () => {
    expect(renderToStaticMarkup(<StatusPill status="BOOKED" />)).toContain("bg-ok-soft text-ok");
    expect(renderToStaticMarkup(<QuotePill status="SENT" closed={false} expired={false} partlyBooked />)).toContain("bg-ok-soft text-ok");
  });
});
