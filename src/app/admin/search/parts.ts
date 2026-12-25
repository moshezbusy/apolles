import { pillAmber, pillGreen, pillRed } from "@/components/ui";
import type { SupplierOutcome, SupplierStat } from "@/server/admin/own-search";
import { ruleLabel, type ServiceChargeRule, type ServiceChargeSettings } from "@/server/service-charge";

// The pill of a supplier's outcome on the admin's search pages.
export function outcomePill(outcome: SupplierOutcome): string {
  if (outcome === "ok") return pillGreen;
  if (outcome === "not_asked") return pillAmber;
  return pillRed;
}

// The main supplier (asked first) did not answer: an agent's search at that moment fails as a
// whole, so no price on the page is what agents would have seen.
export function mainFailed(suppliers: SupplierStat[]): boolean {
  const main = suppliers[0];
  return main !== undefined && main.outcome !== "ok" && main.outcome !== "not_asked";
}

export const MAIN_FAILED = "The main supplier did not answer, so an agent searching at that moment would have got an error. No price here is one agents would have seen.";

// The Apolles service charge the admin's search adds, to show what an agent pays (2026-12-25):
// "default" (every agency without a rule of its own) or one agency with its own rule. Only an id
// comes from the address; the rule is read on the server.
export type ChargeChoice = { id: string; label: string; rule: ServiceChargeRule };

export function chargeChoices(settings: ServiceChargeSettings): ChargeChoice[] {
  return [
    { id: "default", label: `Default rule (${ruleLabel(settings.default)})`, rule: settings.default },
    ...settings.agencies.map((a) => ({ id: a.agencyId, label: `${a.name} (${ruleLabel(a.rule)})`, rule: a.rule })),
  ];
}

// The chosen one; anything else (missing, unknown, not a string) is the default.
export function pickCharge(choices: ChargeChoice[], raw: string | string[] | undefined): ChargeChoice {
  const id = Array.isArray(raw) ? raw[0] : raw;
  return choices.find((c) => c.id === id) ?? choices[0]!;
}
