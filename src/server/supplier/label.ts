import { isDemoSupplier } from "./index";

// The supplier's name as an admin sees it (owner decision 2026-12-01,
// docs/plans/2026-12-01-admin-supplier-tag-and-search-screens.md). Server only: it is used by
// admin pages (requireAdmin) and never by an agent page, a client quote page or a client
// component. "expedia" is the main supplier, which is the fake one while SUPPLIER_MODE=fake.
export type SupplierLabel = "Expedia" | "Hotelbeds" | "Fake";

export function supplierLabel(supplier: string | null | undefined): SupplierLabel {
  if (supplier === "hotelbeds") return "Hotelbeds";
  return isDemoSupplier() ? "Fake" : "Expedia";
}
