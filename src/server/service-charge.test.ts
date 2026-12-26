import { beforeEach, describe, expect, it } from "vitest";
import { Prisma } from "@/generated/prisma/client";
import { db } from "@/server/db";
import {
  agencyPaysMinor,
  keptServiceCharge,
  parseServiceCharge,
  serviceChargeKeptOfPaid,
  serviceChargeMinor,
  serviceChargeRuleFor,
  serviceChargeSettings,
  serviceChargeSql,
  setAgencyServiceCharge,
  setDefaultServiceCharge,
  supplierRefundToAgency,
  ZERO_RULE,
} from "@/server/service-charge";
import { resetTestDb } from "@/test/db";

describe("the charge (pure)", () => {
  it("is 0 with no rule", () => {
    expect(serviceChargeMinor(ZERO_RULE, 123_456, 1)).toBe(0);
  });
  it("a percent is of the supplier's total, rounded half up once", () => {
    expect(serviceChargeMinor({ type: "PERCENT", value: 1000 }, 50_000, 1)).toBe(5_000); // 10%
    expect(serviceChargeMinor({ type: "PERCENT", value: 250 }, 10_001, 2)).toBe(250); // 2.5% of 100.01 = 2.500 25
    expect(serviceChargeMinor({ type: "PERCENT", value: 150 }, 100, 1)).toBe(2); // 1.5 cents → 2
    expect(serviceChargeMinor({ type: "PERCENT", value: 149 }, 100, 1)).toBe(1); // 1.49 cents → 1
  });
  it("a fixed amount is per room", () => {
    expect(serviceChargeMinor({ type: "FIXED", value: 1_500 }, 80_000, 3)).toBe(4_500);
  });
  it("refuses amounts it cannot work out safely", () => {
    expect(() => serviceChargeMinor({ type: "PERCENT", value: 1000 }, -1, 1)).toThrow();
    expect(() => serviceChargeMinor({ type: "FIXED", value: 100 }, 100, 0)).toThrow();
    expect(() => serviceChargeMinor({ type: "PERCENT", value: 1000 }, 1.5, 1)).toThrow();
  });
  it("what the agency pays is the supplier's total plus the charge", () => {
    expect(agencyPaysMinor({ totalMinor: 40_000, serviceChargeMinor: 1_200 })).toBe(41_200);
  });
});

describe("the agent's typed rule", () => {
  it("reads a percent up to 50 and USD per room up to 1,000", () => {
    expect(parseServiceCharge("PERCENT", "12.5")).toEqual({ type: "PERCENT", value: 1250 });
    expect(parseServiceCharge("PERCENT", "")).toEqual({ type: "PERCENT", value: 0 });
    expect(parseServiceCharge("FIXED", "15")).toEqual({ type: "FIXED", value: 1500 });
    expect(parseServiceCharge("PERCENT", "50.01")).toBeNull();
    expect(parseServiceCharge("FIXED", "1000.01")).toBeNull();
    expect(parseServiceCharge("PERCENT", "-1")).toBeNull();
    expect(parseServiceCharge("PERCENT", "1e3")).toBeNull();
    expect(parseServiceCharge("OTHER", "1")).toBeNull();
  });
});

describe("the charge in the database (search filters)", () => {
  // The SQL expression must give exactly what serviceChargeMinor gives, for every rule.
  it("matches the code to the cent", async () => {
    const totals = [0, 1, 99, 100, 149, 150, 9_999, 10_001, 123_457, 99_999_999];
    const rules = [ZERO_RULE, { type: "PERCENT" as const, value: 1 }, { type: "PERCENT" as const, value: 1250 }, { type: "PERCENT" as const, value: 5000 }, { type: "FIXED" as const, value: 1234 }];
    for (const rule of rules) {
      for (const rooms of [1, 3]) {
        const rows = await db.$queryRaw<{ t: number; agent: bigint }[]>`
          SELECT r."t", ${serviceChargeSql(rule, rooms, Prisma.sql`r."t"`)} AS "agent"
          FROM unnest(${totals}::int[]) AS r("t")`;
        for (const row of rows) expect(Number(row.agent)).toBe(row.t + serviceChargeMinor(rule, row.t, rooms));
      }
    }
  });
});

describe("cancellation: the charge kept in the supplier's proportion", () => {
  it("nothing kept when the supplier keeps nothing, all when it keeps everything", () => {
    expect(keptServiceCharge(1_000, 0, 50_000)).toBe(0);
    expect(keptServiceCharge(1_000, 50_000, 50_000)).toBe(1_000);
  });
  it("a share in between, rounded down (in the agency's favour)", () => {
    expect(keptServiceCharge(1_000, 25_000, 50_000)).toBe(500);
    expect(keptServiceCharge(1_001, 25_000, 50_000)).toBe(500);
    expect(keptServiceCharge(0, 25_000, 50_000)).toBe(0);
  });
  it("reads the kept charge back from what the agency ended up paying", () => {
    const S = 1_001;
    const T = 50_000;
    for (const C of [0, 1, 7, 25_000, 33_333, 49_999, 50_000]) {
      const paid = C + keptServiceCharge(S, C, T);
      expect(serviceChargeKeptOfPaid(S, T, paid)).toBe(keptServiceCharge(S, C, T));
    }
    expect(serviceChargeKeptOfPaid(0, T, 12_345)).toBe(0);
    expect(serviceChargeKeptOfPaid(S, T, 0)).toBe(0);
    // A paid amount no supplier charge gives (an admin's refund): the charge's share of it.
    expect(serviceChargeKeptOfPaid(100, 1_000, 551)).toBeGreaterThanOrEqual(0);
    expect(serviceChargeKeptOfPaid(100, 1_000, 551)).toBeLessThanOrEqual(100);
    // Never more than the charge, never more than what was paid.
    expect(serviceChargeKeptOfPaid(100, 1_000, 5_000)).toBe(100);
  });

  it("a booking cancelled by the hotel: the supplier's refund, plus the charge in the same share", () => {
    // Full refund: all of the charge comes back.
    expect(supplierRefundToAgency(10_000, 100_000, 110_000, 100_000)).toEqual({ refundMinor: 110_000, maxMinor: 100_000 });
    // The supplier keeps 30%: Apolles keeps 30% of its charge.
    expect(supplierRefundToAgency(10_000, 100_000, 110_000, 70_000)).toEqual({ refundMinor: 77_000, maxMinor: 100_000 });
    // The agency's charge is read back the same way by the reconciliation.
    expect(serviceChargeKeptOfPaid(10_000, 100_000, 110_000 - 77_000)).toBe(3_000);
    // Out of range: nothing, more than the supplier's price, not a whole number of cents.
    expect(supplierRefundToAgency(10_000, 100_000, 110_000, 0)).toBeNull();
    expect(supplierRefundToAgency(10_000, 100_000, 110_000, 100_001)).toBeNull();
    expect(supplierRefundToAgency(10_000, 100_000, 110_000, 1.5)).toBeNull();
    // No charge, or a payment that is not the supplier's total plus the charge: as entered, up to what was paid.
    expect(supplierRefundToAgency(0, 100_000, 100_000, 100_000)).toEqual({ refundMinor: 100_000, maxMinor: 100_000 });
    expect(supplierRefundToAgency(10_000, 100_000, 105_000, 105_000)).toEqual({ refundMinor: 105_000, maxMinor: 105_000 });
  });
});

describe("the rules (admin)", () => {
  beforeEach(async () => {
    await resetTestDb();
    await db.user.create({ data: { id: "admin", email: "admin@test.local", name: "Admin", role: "ADMIN" } });
    for (const id of ["A", "B"]) await db.agency.create({ data: { id, name: `Agency ${id}`, country: "IL", bankReference: `APL-${id}` } });
  });

  it("starts at 0 for every agency", async () => {
    expect(await serviceChargeRuleFor("A")).toEqual(ZERO_RULE);
    expect(await serviceChargeSettings()).toEqual({ default: ZERO_RULE, agencies: [] });
  });

  it("the default applies to every agency without its own rule; an agency's own rule wins", async () => {
    expect(await setDefaultServiceCharge("admin", { type: "PERCENT", value: "5" })).toEqual({ ok: true });
    expect(await setAgencyServiceCharge("admin", "B", { type: "FIXED", value: "20" })).toEqual({ ok: true });
    expect(await serviceChargeRuleFor("A")).toEqual({ type: "PERCENT", value: 500 });
    expect(await serviceChargeRuleFor("B")).toEqual({ type: "FIXED", value: 2000 });
    const settings = await serviceChargeSettings();
    expect(settings.default).toEqual({ type: "PERCENT", value: 500 });
    expect(settings.agencies).toEqual([{ agencyId: "B", name: "Agency B", rule: { type: "FIXED", value: 2000 } }]);
    // Back to the default.
    expect(await setAgencyServiceCharge("admin", "B", { type: "", value: "" })).toEqual({ ok: true });
    expect(await serviceChargeRuleFor("B")).toEqual({ type: "PERCENT", value: 500 });
  });

  it("writes an audit row for every change, with the values before and after", async () => {
    await setDefaultServiceCharge("admin", { type: "PERCENT", value: "5" });
    await setAgencyServiceCharge("admin", "A", { type: "FIXED", value: "10" });
    const rows = await db.auditLog.findMany({ orderBy: { createdAt: "asc" } });
    expect(rows.map((r) => [r.action, r.targetType, r.targetId])).toEqual([
      ["service-charge.default", "PlatformSetting", "default"],
      ["service-charge.agency", "Agency", "A"],
    ]);
    expect(rows[0]!.before).toEqual({ type: "PERCENT", value: 0 });
    expect(rows[0]!.after).toEqual({ type: "PERCENT", value: 500 });
    expect(rows[1]!.before).toEqual({ type: null, value: null });
    expect(rows[1]!.after).toEqual({ type: "FIXED", value: 1000 });
  });

  it("refuses values out of range, unknown fields and unknown agencies", async () => {
    expect(await setDefaultServiceCharge("admin", { type: "PERCENT", value: "60" })).toMatchObject({ ok: false });
    expect(await setDefaultServiceCharge("admin", { type: "PERCENT", value: "5", extra: "x" } as never)).toMatchObject({ ok: false });
    expect(await setAgencyServiceCharge("admin", "nope", { type: "PERCENT", value: "5" })).toMatchObject({ ok: false });
    expect(await serviceChargeRuleFor("A")).toEqual(ZERO_RULE);
    expect(await db.auditLog.count()).toBe(0);
  });
});
