import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import { audit } from "@/server/audit";
import { db } from "@/server/db";

// Apolles' service charge (owner decision 2026-12-25, docs/plans/2026-12-25-apolles-service-charge.md):
// Apolles' own addition on top of the supplier's price, that the agency pays and Apolles keeps.
// An admin sets a default for every agency and, when wanted, an agency's own rule. It starts at
// 0: Expedia allows an addition only with its approval and on a line of its own (BP5), so nothing
// any agent sees changes until the owner raises it.
// The supplier's price is never changed: the charge is always a separate amount, in integer
// cents, worked out on the server from the agency's rule.

export type ServiceChargeRule = { type: "PERCENT" | "FIXED"; value: number }; // basis points | cents per room
export const ZERO_RULE: ServiceChargeRule = { type: "PERCENT", value: 0 };

// The limits an admin can set: up to 50%, or up to USD 1,000 per room.
const MAX_PERCENT_BP = 5_000;
const MAX_FIXED_CENTS = 100_000;

// The charge on a supplier total for `rooms` rooms: a percent of the total rounded half up once
// (as quotes round), or the fixed amount for each room.
export function serviceChargeMinor(rule: ServiceChargeRule, supplierTotalMinor: number, rooms: number): number {
  if (!Number.isSafeInteger(supplierTotalMinor) || supplierTotalMinor < 0) throw new Error("service charge: the total must be whole cents, not negative");
  if (!Number.isSafeInteger(rooms) || rooms < 1) throw new Error("service charge: at least one room");
  if (!Number.isSafeInteger(rule.value) || rule.value < 0) throw new Error("service charge: the rule must be whole and not negative");
  const charge = rule.type === "FIXED" ? rule.value * rooms : Math.floor((supplierTotalMinor * rule.value + 5_000) / 10_000);
  if (!Number.isSafeInteger(charge)) throw new Error("service charge: too large");
  return charge;
}

// What the agency pays for a booking: the supplier's total and Apolles' charge.
export function agencyPaysMinor(booking: { totalMinor: number; serviceChargeMinor: number }): number {
  return booking.totalMinor + booking.serviceChargeMinor;
}

// The same in SQL, on a column of supplier totals (the search filters by what the agency pays):
// the supplier total plus the charge, exactly as serviceChargeMinor works it out (integer
// division of numbers that are never negative rounds down, as Math.floor does).
export function serviceChargeSql(rule: ServiceChargeRule, rooms: number, total: Prisma.Sql): Prisma.Sql {
  if (rule.value === 0) return Prisma.sql`(${total})::bigint`;
  if (rule.type === "FIXED") return Prisma.sql`((${total})::bigint + ${rule.value * rooms}::bigint)`;
  return Prisma.sql`((${total})::bigint + ((${total})::bigint * ${rule.value}::bigint + 5000) / 10000)`;
}

// Cancellation (owner's answer, 2026-12-25): the charge is refunded the way the supplier's price
// is. The supplier keeps `supplierChargeMinor` of `supplierTotalMinor`: Apolles keeps the same
// share of its charge, rounded down (in the agency's favour); nothing kept, or all of it, exactly.
export function keptServiceCharge(serviceChargeMinor: number, supplierChargeMinor: number, supplierTotalMinor: number): number {
  if (serviceChargeMinor <= 0 || supplierChargeMinor <= 0 || supplierTotalMinor <= 0) return 0;
  if (supplierChargeMinor >= supplierTotalMinor) return serviceChargeMinor;
  return Math.floor((serviceChargeMinor * supplierChargeMinor) / supplierTotalMinor);
}

// A booking cancelled by the hotel: the admin enters what the supplier gives back of its own
// price (`supplierRefundMinor`), and Apolles' charge comes back in the same share (owner decision
// 2026-12-25: all of it on a full refund). The most the admin may enter is the supplier's total
// when the agency paid exactly that plus the charge; otherwise (an older or odd payment) what was
// paid, refunded as entered. null = out of range.
export function supplierRefundToAgency(serviceChargeMinor: number, supplierTotalMinor: number, paidMinor: number, supplierRefundMinor: number): { refundMinor: number; maxMinor: number } | null {
  const consistent = serviceChargeMinor > 0 && paidMinor === supplierTotalMinor + serviceChargeMinor;
  const maxMinor = consistent ? supplierTotalMinor : paidMinor;
  if (!Number.isSafeInteger(supplierRefundMinor) || supplierRefundMinor < 1 || supplierRefundMinor > maxMinor) return null;
  if (!consistent) return { refundMinor: supplierRefundMinor, maxMinor };
  const kept = keptServiceCharge(serviceChargeMinor, supplierTotalMinor - supplierRefundMinor, supplierTotalMinor);
  return { refundMinor: Math.min(paidMinor, supplierRefundMinor + serviceChargeMinor - kept), maxMinor };
}

// How much of a booking's charge Apolles kept, read back from what the agency ended up paying
// (charged, less any refund): the reconciliation counts it as Apolles' revenue, not as money the
// supplier should bill. Exact for every amount a cancellation works out (the supplier's charge
// plus the kept share, which only grows with it, so one supplier charge gives each amount); any
// other amount (a refund an admin entered) keeps the charge's share of it.
export function serviceChargeKeptOfPaid(serviceChargeMinor: number, supplierTotalMinor: number, paidMinor: number): number {
  if (serviceChargeMinor <= 0 || paidMinor <= 0) return 0;
  if (paidMinor >= supplierTotalMinor + serviceChargeMinor) return serviceChargeMinor;
  const paysFor = (c: number) => c + keptServiceCharge(serviceChargeMinor, c, supplierTotalMinor);
  let low = 0;
  let high = supplierTotalMinor;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (paysFor(mid) < paidMinor) low = mid + 1;
    else high = mid;
  }
  if (paysFor(low) === paidMinor) return paidMinor - low;
  return Math.min(serviceChargeMinor, Math.floor((serviceChargeMinor * paidMinor) / (supplierTotalMinor + serviceChargeMinor)));
}

// What an admin typed: a percent (up to 2 decimals, 0 to 50) or USD per room (0 to 1,000, with
// cents). Empty means 0. null = not valid.
export function parseServiceCharge(type: string, raw: string): ServiceChargeRule | null {
  const value = raw.trim() === "" ? "0" : raw.trim();
  const m = /^(\d{1,5})(?:\.(\d{1,2}))?$/.exec(value);
  if (!m) return null;
  const hundredths = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  if (type === "PERCENT") return hundredths <= MAX_PERCENT_BP ? { type: "PERCENT", value: hundredths } : null;
  if (type === "FIXED") return hundredths <= MAX_FIXED_CENTS ? { type: "FIXED", value: hundredths } : null;
  return null;
}

const DEFAULT_ID = "default";

function ruleOf(type: "PERCENT" | "FIXED" | null | undefined, value: number | null | undefined): ServiceChargeRule | null {
  return type && typeof value === "number" ? { type, value } : null;
}

// The rule an agency pays by now: its own, else the default, else 0.
export async function serviceChargeRuleFor(agencyId: string): Promise<ServiceChargeRule> {
  const [agency, platform] = await Promise.all([
    db.agency.findUnique({ where: { id: agencyId }, select: { serviceChargeType: true, serviceChargeValue: true } }),
    db.platformSetting.findUnique({ where: { id: DEFAULT_ID }, select: { serviceChargeType: true, serviceChargeValue: true } }),
  ]);
  return ruleOf(agency?.serviceChargeType, agency?.serviceChargeValue) ?? ruleOf(platform?.serviceChargeType, platform?.serviceChargeValue) ?? ZERO_RULE;
}

export type ServiceChargeSettings = { default: ServiceChargeRule; agencies: { agencyId: string; name: string; rule: ServiceChargeRule }[] };

// The admin's settings page: the default and every agency with a rule of its own (few: bounded).
export async function serviceChargeSettings(): Promise<ServiceChargeSettings> {
  const [platform, agencies] = await Promise.all([
    db.platformSetting.findUnique({ where: { id: DEFAULT_ID } }),
    db.agency.findMany({ where: { serviceChargeType: { not: null } }, select: { id: true, name: true, serviceChargeType: true, serviceChargeValue: true }, orderBy: { name: "asc" }, take: 500 }),
  ]);
  return {
    default: ruleOf(platform?.serviceChargeType, platform?.serviceChargeValue) ?? ZERO_RULE,
    agencies: agencies.flatMap((a) => {
      const rule = ruleOf(a.serviceChargeType, a.serviceChargeValue);
      return rule ? [{ agencyId: a.id, name: a.name, rule }] : [];
    }),
  };
}

const input = z.object({ type: z.string().max(10), value: z.string().max(20) }).strict();
export type ServiceChargeResult = { ok: true } | { ok: false; error: string };
const RANGE_ERROR = "Enter a percent from 0 to 50, or a USD amount per room from 0 to 1,000, with up to 2 decimals.";

// The default for every agency without its own rule. The callers ran requireAdmin().
export async function setDefaultServiceCharge(adminId: string, raw: z.input<typeof input>): Promise<ServiceChargeResult> {
  const parsed = input.safeParse(raw);
  const rule = parsed.success ? parseServiceCharge(parsed.data.type, parsed.data.value) : null;
  if (!rule) return { ok: false, error: RANGE_ERROR };
  await db.$transaction(async (tx) => {
    const before = await tx.platformSetting.findUnique({ where: { id: DEFAULT_ID } });
    await tx.platformSetting.upsert({
      where: { id: DEFAULT_ID },
      create: { id: DEFAULT_ID, serviceChargeType: rule.type, serviceChargeValue: rule.value },
      update: { serviceChargeType: rule.type, serviceChargeValue: rule.value },
    });
    const was = ruleOf(before?.serviceChargeType, before?.serviceChargeValue) ?? ZERO_RULE;
    await audit(adminId, "service-charge.default", "PlatformSetting", DEFAULT_ID, was, rule, tx);
  });
  return { ok: true };
}

// An agency's own rule; "" as the type takes it away (the agency then pays the default).
export async function setAgencyServiceCharge(adminId: string, agencyId: string, raw: z.input<typeof input>): Promise<ServiceChargeResult> {
  const parsed = input.safeParse(raw);
  if (!parsed.success) return { ok: false, error: RANGE_ERROR };
  const clear = parsed.data.type === "";
  const rule = clear ? null : parseServiceCharge(parsed.data.type, parsed.data.value);
  if (!clear && !rule) return { ok: false, error: RANGE_ERROR };
  if (typeof agencyId !== "string" || agencyId.length === 0 || agencyId.length > 64) return { ok: false, error: "This agency was not found." };
  const done = await db.$transaction(async (tx) => {
    const before = await tx.agency.findUnique({ where: { id: agencyId }, select: { serviceChargeType: true, serviceChargeValue: true } });
    if (!before) return false;
    await tx.agency.update({ where: { id: agencyId }, data: { serviceChargeType: rule?.type ?? null, serviceChargeValue: rule?.value ?? null } });
    await audit(adminId, "service-charge.agency", "Agency", agencyId, { type: before.serviceChargeType, value: before.serviceChargeValue }, { type: rule?.type ?? null, value: rule?.value ?? null }, tx);
    return true;
  });
  return done ? { ok: true } : { ok: false, error: "This agency was not found." };
}

// "12.5%" or "USD 15.00 per room", for admin pages.
export function ruleLabel(rule: ServiceChargeRule): string {
  const amount = (rule.value / 100).toFixed(2);
  return rule.type === "PERCENT" ? `${amount.replace(/\.?0+$/, "")}%` : `USD ${amount} per room`;
}
