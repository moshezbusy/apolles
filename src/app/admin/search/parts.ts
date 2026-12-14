import { pillAmber, pillGreen, pillRed } from "@/components/ui";
import type { SupplierOutcome } from "@/server/admin/own-search";

// The pill of a supplier's outcome on the admin's search pages.
export function outcomePill(outcome: SupplierOutcome): string {
  if (outcome === "ok") return pillGreen;
  if (outcome === "not_asked") return pillAmber;
  return pillRed;
}
