import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

// UX review 2026-12-12, item 2: the filters apply as soon as they change, with no button.
describe("filters apply at once", () => {
  it("builds the results address from the form, in the form's order, keeping empty fields as a sent form would", async () => {
    const { filtersHref } = await import("./AutoFiltersForm");
    expect(
      filtersHref("/search/abc", [
        ["quote", "q1"],
        ["sort", "price_asc"],
        ["name", ""],
        ["stars", "5"],
        ["stars", "4"],
        ["free", "1"],
      ]),
    ).toBe("/search/abc?quote=q1&sort=price_asc&name=&stars=5&stars=4&free=1");
    expect(filtersHref("/search/abc", [])).toBe("/search/abc");
  });

  it("without JavaScript the Apply button is still there; it is the only way the form is sent then", async () => {
    const { ApplyWithoutScript } = await import("./AutoFiltersForm");
    expect(renderToStaticMarkup(<ApplyWithoutScript className="btn">Apply filters</ApplyWithoutScript>)).toBe('<button type="submit" class="btn">Apply filters</button>');
  });
});
