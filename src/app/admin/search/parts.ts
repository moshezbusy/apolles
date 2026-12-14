import { pillAmber, pillGreen, pillRed } from "@/components/ui";
import type { SupplierOutcome, SupplierStat } from "@/server/admin/own-search";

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
