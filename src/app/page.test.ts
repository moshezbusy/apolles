import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

// Screen 01: the public homepage (plan 7). No prices, no hotels and no supplier brand: hotel
// search is for signed-in, verified agents only.
describe("home page", () => {
  it("explains Apolles to travel agents and links to Join and Agent Login, one name for the join button (UX review 2026-12-12)", async () => {
    const { default: Home } = await import("./page");
    const html = renderToStaticMarkup(createElement(Home));
    expect(html).toContain("Hotel booking, built for travel agents");
    expect(html).toMatch(/<a[^>]*href="\/join"[^>]*>Join Apolles<\/a>/);
    expect(html).toMatch(/<a[^>]*href="\/login"[^>]*>Agent Login<\/a>/);
    for (const section of ["How it works", "Send options. Let your client choose.", "Who can join Apolles?"]) expect(html).toContain(section);
    expect(html).not.toMatch(/expedia/i);
    for (const other of ["Join as a Travel Agent", "Apply for Access"]) expect(html).not.toContain(other);
    // The same dark bar and "apolles." wordmark as the agent pages.
    expect(html).toMatch(/<header[^>]*bg-night[^>]*>[\s\S]*apolles<span aria-hidden="true" class="text-accent">\.<\/span>/);
  });
});
