import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SectionTabs } from "./SectionTabs";

// Owner decision 2026-12-08 (calmer design): the header has no menus; the pages under Quotes and
// Reporting are tabs at the top of each page.
describe("SectionTabs", () => {
  const links = (html: string) => [...html.matchAll(/<a[^>]*href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map((m) => `${m[1]} ${m[2]}`);

  it("Quotes: All quotes and Clients, the open one marked", () => {
    const html = renderToStaticMarkup(<SectionTabs section="quotes" current="/clients" />);
    expect(html).toMatch(/<nav[^>]*aria-label="Quotes pages"/);
    expect(links(html)).toEqual(["/quotes All quotes", "/clients Clients"]);
    expect(html).toMatch(/<a[^>]*href="\/clients"[^>]*aria-current="page"|<a[^>]*aria-current="page"[^>]*href="\/clients"/);
    expect(html.match(/aria-current/g)).toHaveLength(1);
  });

  it("Reporting: Overview and Balance history", () => {
    const html = renderToStaticMarkup(<SectionTabs section="reporting" current="/reporting" />);
    expect(html).toMatch(/<nav[^>]*aria-label="Reporting pages"/);
    expect(links(html)).toEqual(["/reporting Overview", "/balance Balance history"]);
    expect(html).toMatch(/<a[^>]*href="\/reporting"[^>]*aria-current="page"|<a[^>]*aria-current="page"[^>]*href="\/reporting"/);
  });
});
