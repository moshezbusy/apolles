// Which supplier a rate or a booking comes from. Admin screens only (owner decision 2026-12-01):
// the pages that draw it call requireAdmin(), and the name is worked out on the server
// (src/server/supplier/label.ts). Never used on an agent page or a client quote page.
export function SupplierTag({ name, className = "" }: { name: string; className?: string }) {
  return (
    <span
      data-supplier-tag
      title="Supplier (admins only)"
      className={`inline-flex items-center whitespace-nowrap rounded-md border border-line bg-cream px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-[0.06em] text-[#5f6863] ${className}`}
    >
      {name}
    </span>
  );
}
