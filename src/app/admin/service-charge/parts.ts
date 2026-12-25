import type { ServiceChargeRule } from "@/server/service-charge";

// Shown above 0 (BP5): an addition to the supplier's price needs its approval first.
export const APPROVAL_WARNING = 'Expedia must approve an addition to its prices (a waiver) before agencies pay more than 0. Agents see it on a separate line, "Affiliate service charge (by Apolles)".';

// A rule as the form shows it: "12.5", "15" (no trailing zeros).
export function ruleFormValue(rule: ServiceChargeRule): string {
  return (rule.value / 100).toFixed(2).replace(/\.?0+$/, "");
}
