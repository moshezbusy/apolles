import Link from "next/link";

// The pages of one header section, as tabs at the top of each of its pages (owner decision
// 2026-12-08, calmer design: the header is four plain words, without menus). Bookings has its
// own status tabs on its page. Soft pills, not underlined (owner's note 2026-12-12: with the
// header's neon line, an underlined tab made two lines one under the other).
const TABS = {
  quotes: { label: "Quotes pages", items: [{ href: "/quotes", label: "All quotes" }, { href: "/clients", label: "Clients" }] },
  reporting: { label: "Reporting pages", items: [{ href: "/reporting", label: "Overview" }, { href: "/balance", label: "Balance history" }] },
} as const;

export function SectionTabs({ section, current }: { section: keyof typeof TABS; current: string }) {
  const tabs = TABS[section];
  return (
    <nav aria-label={tabs.label} className="mb-5 flex gap-1 text-[14px]">
      {tabs.items.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={t.href === current ? "page" : undefined}
          className={`rounded-full px-3.5 py-1.5 font-semibold ${t.href === current ? "bg-white text-ink shadow-[0_1px_3px_rgba(12,13,14,0.12)] ring-1 ring-line" : "text-[#4a4f5c] hover:bg-white/70 hover:text-brand"}`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
