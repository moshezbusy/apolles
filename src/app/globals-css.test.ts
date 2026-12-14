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

  // Owner request 2026-12-14: no fixed colours on the admin screens. Every colour the shared
  // pieces wrote as a value is a named token now, with the same value (nothing looks different).
  it("names every colour the shared pieces use", () => {
    const tokens: Record<string, string> = {
      "line-strong": "#dde1ea", "line-hover": "#c9ced9", "line-soft": "#eceff5", placeholder: "#9ca1ad", subtle: "#5a5f6c", "ink-2": "#4a4f5c", "muted-2": "#666b78",
      danger: "#8a3f32", "danger-dark": "#74342a", "danger-line": "#edd9d4", "danger-soft": "#fbf4f2", "danger-ring": "#c9786b", alert: "#9b3b2e", "alert-soft": "#fbecea",
      warn: "#6f5a20", "warn-line": "#eadfbe", "warn-soft": "#fff9e9", amber: "#8a5a00", "amber-soft": "#fff4d6", caution: "#8a6d1f", "caution-soft": "#fff2c7", "ok-line": "#cfe6d6",
    };
    for (const [name, value] of Object.entries(tokens)) expect(css, name).toContain(`--color-${name}: ${value};`);
    expect(css).toMatch(/--shadow-card: 0 14px 36px rgb\(12 13 14 \/ 0\.08\);/);
    expect(css).toMatch(/--shadow-menu: 0 1[58]px 38px rgb\(12 13 14 \/ 0\.14\);/);
  });

  it("uses the Heebo font", () => {
    expect(css).toMatch(/--font-sans: var\(--font-heebo\)/);
  });
});
