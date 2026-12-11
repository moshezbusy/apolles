"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

// Which part of the agent header the open page belongs to (mockups 07 to 19): the booking flow
// (search, guest details, review) is Search; clients are under Quotes; the balance is under
// Reporting. Read from the browser's path, so it follows every navigation (the header itself is
// drawn once by the layout).
export type NavSectionId = "search" | "quotes" | "bookings" | "reporting";

export function sectionOf(path: string | null): NavSectionId | null {
  if (!path) return null;
  const top = `/${path.split("/")[1] ?? ""}`;
  if (top === "/search" || top === "/book") return "search";
  if (top === "/quotes" || top === "/clients") return "quotes";
  if (top === "/bookings") return "bookings";
  if (top === "/reporting" || top === "/balance") return "reporting";
  return null;
}

// The open section (owner decision 2026-12-11): white, with a 3px neon line at the bottom of
// the dark header.
const ACTIVE = "!text-white shadow-[inset_0_-3px_0_var(--color-accent)]";

// A header link (Search, Quotes, Bookings, Reporting) that is marked while its section is open.
export function SectionLink({ section, href, className, children }: { section: NavSectionId; href: string; className: string; children: ReactNode }) {
  const path = usePathname();
  const active = sectionOf(path) === section;
  // "page" only on the page itself; elsewhere in its section "true" (the page's own tabs mark the page).
  return (
    <Link href={href} aria-current={active ? (path === href ? "page" : "true") : undefined} className={`${className} ${active ? ACTIVE : ""}`}>
      {children}
    </Link>
  );
}

// A link in a menu or the phone menu: marked (aria-current) when it is the page that is open.
export function MenuLink({ href, className, children }: { href: string; className: string; children: ReactNode }) {
  const current = usePathname() === href;
  return (
    <Link href={href} aria-current={current ? "page" : undefined} className={className}>
      {children}
    </Link>
  );
}
