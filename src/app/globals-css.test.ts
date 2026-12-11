import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const css = readFileSync(fileURLToPath(new URL("./globals.css", import.meta.url)), "utf8");

describe("globals.css", () => {
  // A dark-mode rule turned the page text light while cards stayed white: the staging
  // tables were unreadable on a Mac in dark mode. The app is light-only.
  it("has no dark-mode rule", () => {
    expect(css).not.toContain("prefers-color-scheme");
  });

  // Owner decision 2026-12-11: black and neon green (design "Apolles new look").
  it("defines the black and neon green colours as theme tokens", () => {
    expect(css).toContain("--color-brand: #0c0d0e;");
    expect(css).toContain("--color-ink: #14161c;");
    expect(css).toContain("--color-canvas: #f7f9ff;");
    expect(css).toContain("--color-night: #0c0d0e;");
    expect(css).toContain("--color-accent: #d9f45b;");
  });

  it("uses the Heebo font for text and titles", () => {
    expect(css).toMatch(/--font-sans: var\(--font-heebo\)/);
    expect(css).toMatch(/--font-serif: var\(--font-heebo\)/);
  });
});
