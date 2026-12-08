import Link from "next/link";

// The pages of one header section, as tabs at the top of each of its pages (owner decision
// 2026-12-08, calmer design: the header is four plain words, without menus). Bookings has its
// own status tabs on its page.
const TABS = {
  quotes: { label: "Quotes pages", items: [{ href: "/quotes", label: "All quotes" }, { href: "/clients", label: "Clients" }] },
  reporting: { label: "Reporting pages", items: [{ href: "/reporting", label: "Overview" }, { href: "/balance", label: "Balance history" }] },
} as const;

export function SectionTabs({ section, current }: { section: keyof typeof TABS; current: string }) {
  const tabs = TABS[section];
  return (
    <nav aria-label={tabs.label} className="mb-5 flex gap-6 border-b border-line text-[14px]">
      {tabs.items.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={t.href === current ? "page" : undefined}
          className={`-mb-px border-b-2 pb-2.5 font-semibold ${t.href === current ? "border-brand text-brand" : "border-transparent text-[#4d5a54] hover:text-brand"}`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
