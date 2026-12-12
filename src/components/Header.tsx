import Link from "next/link";
import { MenuLink, SectionLink, type NavSectionId } from "@/components/NavSection";
import { PhoneMenu, PhoneMenuSection, phoneMenuItem } from "@/components/PhoneMenu";
import { SignOutButton } from "@/components/SignOutButton";
import { formatUsd } from "@/lib/money";
import { ChevronIcon } from "@/components/ChevronIcon";

// Agent header (mockup 07; owner decision 2026-12-08, calmer design; owner decision 2026-12-11,
// black and neon green: a near-black bar, the open section white with a neon line under it,
// the "apolles." wordmark with a neon dot): four plain words, Search,
// Quotes, Bookings and Reporting, with no menus. The pages under them are tabs inside each page
// (SectionTabs.tsx: Quotes has All quotes and Clients, Reporting has Overview and Balance history;
// Bookings has its status tabs). The balance and the agency menu stay. Below lg the words do not
// fit: a "Menu" button opens one panel with them, the agency's settings and Sign out (plan 9).
// data-menu: MenuCloser closes an open menu on a tap outside. The section of the open page is
// marked (NavSection.tsx), in the bar and in the phone menu.

const SECTIONS: { section: NavSectionId; href: string; label: string }[] = [
  { section: "search", href: "/search", label: "Search" },
  { section: "quotes", href: "/quotes", label: "Quotes" },
  { section: "bookings", href: "/bookings", label: "Bookings" },
  { section: "reporting", href: "/reporting", label: "Reporting" },
];

const dropdownItem = "rounded-[7px] px-2.5 py-2 text-left text-[12.5px] text-[#4a4f5c] hover:bg-[#f2f4fa] hover:text-brand";

// "Test Travel" → "TT", "Caryotrip" → "CA". Shown in the avatar circle.
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? words.slice(0, 2).map((w) => w[0]).join("") : (words[0] ?? "").slice(0, 2);
  return letters.toUpperCase();
}

// "2 new": quotes with a client selection or message the agent has not opened yet.
function NewBadge({ count }: { count: number }) {
  return count > 0 ? (
    <span className="ml-1 rounded-full bg-accent px-1.5 py-0.5 text-[10.5px] font-bold leading-none text-night">
      {count} new<span className="sr-only"> {count === 1 ? "quote with a client selection" : "quotes with client selections"}</span>
    </span>
  ) : null;
}

// `newSelections`: the agency's quotes with a client selection not opened yet (a badge on Quotes).
export function Header({ agencyName, balanceCents, newSelections = 0 }: { agencyName: string; balanceCents: number; newSelections?: number }) {
  return (
    <header className="sticky top-0 z-30 h-16 bg-night">
      <div className="mx-auto flex h-full w-[min(1260px,calc(100%-40px))] items-center gap-4 sm:gap-7">
        <Link href="/search" aria-label="Apolles" className="text-[22px] font-bold tracking-[-0.5px] text-white">
          apolles<span aria-hidden="true" className="text-accent">.</span>
        </Link>

        <nav aria-label="Main" className="hidden h-full items-center gap-7 text-[15px] lg:flex">
          {SECTIONS.map((item) => (
            <SectionLink key={item.href} section={item.section} href={item.href} className="flex h-full items-center font-medium text-night-muted outline-none hover:text-white focus-visible:text-white focus-visible:underline focus-visible:decoration-2 focus-visible:underline-offset-8">
              {item.label}
              {item.section === "quotes" ? <NewBadge count={newSelections} /> : null}
            </SectionLink>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-2.5 sm:gap-3.5">
          {/* The amount is the link's first text (screen readers say it first); the small
              "Balance" label is drawn above it with flex-col-reverse, as in the mockup. */}
          <Link
            href="/balance"
            className="flex flex-col-reverse items-end rounded-[10px] border border-night-line px-[11px] py-1.5 text-[12.5px] font-semibold leading-tight tabular-nums text-white hover:border-night-muted"
          >
            {formatUsd(balanceCents)}
            <small className="text-[11px] font-medium text-night-muted">Balance</small>
          </Link>

          <details data-menu="nav" className="relative hidden lg:block">
            <summary className="flex cursor-pointer list-none items-center gap-2 text-[12.5px] text-night-muted hover:text-white [&::-webkit-details-marker]:hidden">
              <span
                aria-hidden="true"
                className="grid h-9 w-9 place-items-center rounded-full bg-accent text-[13px] font-bold text-night"
              >{initials(agencyName)}</span>
              <span className="sr-only sm:not-sr-only sm:max-w-[220px] sm:truncate">{agencyName}</span>
              <ChevronIcon className="h-4 w-4" />
            </summary>
            <div className="absolute right-0 z-40 mt-2.5 flex w-[190px] flex-col rounded-[11px] border border-[#e2e6ee] bg-white p-[7px] shadow-[0_15px_38px_rgba(12,13,14,0.14)]">
              <Link href="/settings" className={dropdownItem}>
                Agency settings
              </Link>
              <Link href="/balance" className={dropdownItem}>
                Balance &amp; top-ups
              </Link>
              <div className="mx-0.5 my-[5px] h-px bg-[#eceff5]" />
              <SignOutButton className={`w-full ${dropdownItem}`} />
            </div>
          </details>

          <PhoneMenu className="lg:hidden" dark>
            <PhoneMenuSection>
              {SECTIONS.map((item) => (
                <MenuLink key={item.href} href={item.href} className={phoneMenuItem}>
                  {item.label}
                  {item.section === "quotes" ? <NewBadge count={newSelections} /> : null}
                </MenuLink>
              ))}
            </PhoneMenuSection>
            <PhoneMenuSection title={agencyName}>
              <MenuLink href="/settings" className={phoneMenuItem}>
                Agency settings
              </MenuLink>
              <MenuLink href="/balance" className={phoneMenuItem}>
                Balance &amp; top-ups
              </MenuLink>
              <SignOutButton className={phoneMenuItem} />
            </PhoneMenuSection>
          </PhoneMenu>
        </div>
      </div>
    </header>
  );
}
