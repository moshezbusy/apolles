import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AdminHeader } from "@/components/AdminHeader";
import { TopupForm, afterSubmit, topUpConfirmText } from "@/app/admin/agencies/[id]/wallet/wallet-forms";

// The section layouts read the header counters for a signed-in admin (none here).
vi.mock("@/server/admin/header", () => ({ countsForAdminHeader: async () => null }));

const SIGN_OUT_FORM = /<form(?=[^>]*method="post")(?=[^>]*action="\/logout")[^>]*>\s*<button[^>]*type="submit"[^>]*>Sign out<\/button>\s*<\/form>/;

const adminDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "admin");

// Every page.tsx under src/app/admin, as a path relative to it ("agencies/new/page.tsx").
function adminPages(dir = adminDir): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return adminPages(full);
    return entry.name === "page.tsx" ? [path.relative(adminDir, full).split(path.sep).join("/")] : [];
  });
}

describe("AdminHeader", () => {
  const html = renderToStaticMarkup(<AdminHeader />);

  it("shows an Agencies link", () => {
    expect(html).toMatch(/<a[^>]*href="\/admin\/agencies"[^>]*>Agencies<\/a>/);
  });

  // Owner request 2026-12-14: the admin follows the black and neon green look (decision
  // 2026-12-11): near-black bar, the "apolles." wordmark with its neon dot and an "Admin" label.
  it("is the near-black bar with the apolles wordmark, its neon dot and an Admin label", () => {
    expect(html).toMatch(/<header[^>]*class="[^"]*\bbg-night\b/);
    const wordmark = /<a [^>]*href="\/admin"[^>]*><span [^>]*>apolles<span [^>]*>\.<\/span><\/span><\/a>/.exec(html)?.[0] ?? "";
    expect(wordmark).toContain('aria-label="Apolles admin"');
    expect(wordmark).toMatch(/<span aria-hidden="true" class="text-accent">\.<\/span>/);
    expect(html).toMatch(/<span[^>]*>Admin<\/span>/);
    expect(html).not.toContain("Apolles Admin");
  });

  it("marks the open tab white with a neon line; the others are light grey", () => {
    const html = renderToStaticMarkup(<AdminHeader active="bookings" />);
    const nav = /<nav aria-label="Main"[\s\S]*?<\/nav>/.exec(html)?.[0] ?? "";
    const open = /<a[^>]*aria-current="page"[^>]*>/.exec(nav)?.[0] ?? "";
    expect(open).toContain('href="/admin/bookings"');
    expect(open).toMatch(/text-paper/);
    expect(open).toMatch(/after:bg-accent/);
    const other = /<a[^>]*href="\/admin\/agencies"[^>]*>/.exec(nav)?.[0] ?? "";
    expect(other).toMatch(/text-night-muted/);
  });

  it("uses the dark Menu button for phones", () => {
    const summary = /<summary[^>]*aria-label="Menu"[^>]*>/.exec(html)?.[0] ?? "";
    expect(summary).toContain("border-night-line");
  });

  it("has a Sign out POST form to /logout", () => {
    expect(html).toMatch(SIGN_OUT_FORM);
  });

  it("shows the counters it is given (never a zero), with words for screen readers", () => {
    const html = renderToStaticMarkup(<AdminHeader counts={{ applications: 2, attention: 0, changeRequests: 5 }} />);
    expect(html).toMatch(/Applications<span[^>]*>2<span class="sr-only"> waiting<\/span><\/span>/);
    expect(html).toMatch(/Change requests<span[^>]*>5<span class="sr-only"> open<\/span><\/span>/);
    expect(html).not.toContain("need attention");
    for (const href of ["/admin/audit", "/admin/security", "/admin/change-requests?status=OPEN"]) expect(html).toContain(`href="${href}"`);
  });

  it("has a Menu for phones (below md) with the four sections and Sign out; the tabs show from md up", () => {
    const html = renderToStaticMarkup(<AdminHeader active="bookings" />);
    const phoneMenu = /<details[^>]*data-menu="nav"[^>]*>\s*<summary[^>]*aria-label="Menu"[\s\S]*?<\/details>/.exec(html)?.[0] ?? "";
    expect(phoneMenu).toMatch(/<details[^>]*class="[^"]*md:hidden/);
    for (const href of ["/admin/agencies", "/admin/applications", "/admin/bookings", "/admin/supplier-log"]) expect(phoneMenu, href).toContain(`href="${href}"`);
    expect(phoneMenu).toMatch(/<a[^>]*href="\/admin\/bookings"[^>]*aria-current="page"|<a[^>]*aria-current="page"[^>]*href="\/admin\/bookings"/);
    expect(phoneMenu).toMatch(SIGN_OUT_FORM);
    expect(html).toMatch(/<nav[^>]*class="[^"]*hidden[^"]*md:flex/);
  });
});

describe("admin pages", () => {
  it("the agencies layout shows the admin header above the page", async () => {
    const { default: AgenciesLayout } = await import("./admin/agencies/layout");
    const html = renderToStaticMarkup(await AgenciesLayout({ children: <p>page body</p> }));
    expect(html).toMatch(SIGN_OUT_FORM);
    expect(html.indexOf('aria-label="Apolles admin"')).toBeGreaterThan(-1);
    expect(html.indexOf('aria-label="Apolles admin"')).toBeLessThan(html.indexOf("<p>page body</p>"));
  });

  // The header (and so Sign out) comes from the agencies layout. Only these pages live outside
  // it: /admin only redirects, and the 2fa pages have their own Sign out form (tested in
  // admin-2fa.test.tsx) because a half-signed-in admin must not see the admin menu.
  it("every admin page is under a console section with the header layout, apart from /admin and the 2fa pages", () => {
    const sections = ["agencies/", "applications/", "bookings/", "search/", "reconciliation/", "service-charge/", "supplier-log/", "audit/", "change-requests/", "security/", "hotel-mapping/"];
    const outside = adminPages().filter((page) => !sections.some((section) => page.startsWith(section)));
    expect(outside.sort()).toEqual(["2fa/page.tsx", "2fa/setup/page.tsx", "page.tsx"]);
    expect(adminPages().filter((page) => page.startsWith("agencies/")).length).toBeGreaterThanOrEqual(4);
    for (const section of sections) {
      const layout = readFileSync(new URL(`./admin/${section}layout.tsx`, import.meta.url), "utf8");
      expect(layout, section).toContain("<AdminHeader");
    }
  });
});

describe("wallet top-up form", () => {
  it("the confirm step shows the received date as DD/MM/YYYY (plan 9)", () => {
    expect(topUpConfirmText(100000, "Sunrise", { bankTransferRef: "TR-9", receivedOn: "2026-11-18" })).toBe(
      "Confirm top-up of USD 1,000.00 to Sunrise? Bank transfer TR-9, received 18/11/2026.",
    );
  });

  it("a look-alike warning keeps the form on its confirm step with what was typed; success clears it; an error keeps the values", () => {
    expect(afterSubmit({ status: "duplicate", message: "This looks like a duplicate" })).toEqual({ stayOnConfirm: true, clearValues: false });
    expect(afterSubmit({ status: "success", message: "ok" })).toEqual({ stayOnConfirm: false, clearValues: true });
    expect(afterSubmit({ status: "info", message: "already recorded" })).toEqual({ stayOnConfirm: false, clearValues: true });
    expect(afterSubmit({ status: "error", message: "no" })).toEqual({ stayOnConfirm: false, clearValues: false });
  });

  it("asks for the bank's own transfer reference and warns against the agency reference", () => {
    const html = renderToStaticMarkup(
      <TopupForm agencyId="a1" agencyName="Sunrise" action={async () => null} />,
    );
    expect(html).toContain("Bank&#x27;s transfer reference (from the bank statement)");
    expect(html).not.toContain(">Bank transfer reference<");
    // The hint is tied to the input, so screen readers read it with the field.
    const hint = html.match(/<p id="([^"]+)"[^>]*>Not the agency reference \(APL-…\)\.<\/p>/);
    expect(hint).not.toBeNull();
    const input = html.match(/<input[^>]*name="bankTransferRef"[^>]*>/)?.[0] ?? "";
    expect(input).toContain(`aria-describedby="${hint?.[1]}"`);
  });
});
