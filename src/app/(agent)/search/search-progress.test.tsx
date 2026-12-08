import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PROGRESS_MESSAGES, SearchProgress, progressMessage } from "./search-progress";

// Owner decision 2026-12-08: staged messages while the results load, instead of an empty screen.
describe("search progress", () => {
  it("moves through the messages as time passes, then stays on the last", () => {
    expect(progressMessage(0)).toBe("Searching for prices…");
    expect(progressMessage(2_600)).toBe("Checking availability…");
    expect(progressMessage(60_000)).toBe(PROGRESS_MESSAGES.at(-1));
    expect(progressMessage(-5)).toBe("Searching for prices…");
  });

  it("is a polite live status, first message on the first draw", () => {
    const html = renderToStaticMarkup(<SearchProgress />);
    expect(html).toMatch(/role="status"/);
    expect(html).toContain("Searching for prices…");
    // Idle (the form before a search): the live region is there, empty.
    expect(renderToStaticMarkup(<SearchProgress overlay active={false} />)).toMatch(/<div role="status"[^>]*><\/div>/);
  });

  it("the overlay form sits over the page (absolute), so nothing below it moves", () => {
    expect(renderToStaticMarkup(<SearchProgress overlay />)).toMatch(/class="[^"]*absolute[^"]*top-full/);
  });
});
