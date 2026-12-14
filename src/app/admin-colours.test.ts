import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Owner request 2026-12-14: the admin screens follow the black and neon green look (decision
// 2026-12-11) through the theme tokens in globals.css only, with no fixed colours. This reads the
// admin pages, the admin header and the shared pieces they use, and fails on a colour written as
// a value: a hex code, rgb()/rgba(), or a Tailwind palette colour (bg-white, text-red-600, ...).

const src = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return filesUnder(full);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

const FILES = [
  ...filesUnder(path.join(src, "app/admin")),
  ...["AdminHeader.tsx", "Wordmark.tsx", "ui.ts", "PhoneMenu.tsx", "StatePanel.tsx", "SupplierTag.tsx", "SignOutButton.tsx", "DemoBanner.tsx", "AuthShell.tsx"].map((name) => path.join(src, "components", name)),
];

const PALETTE = "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose";
const FIXED = [
  { name: "hex colour", re: /#[0-9a-fA-F]{3,8}\b/g },
  { name: "rgb colour", re: /\brgba?\(/g },
  { name: "palette colour", re: new RegExp(`\\b(?:bg|text|border|ring|fill|stroke|from|to|via|divide|outline|decoration|shadow|accent|caret)-(?:white|black|(?:${PALETTE})-\\d{2,3})\\b`, "g") },
];

describe("admin screens: no fixed colours", () => {
  it("covers the admin pages", () => {
    expect(FILES.filter((f) => f.includes(`${path.sep}admin${path.sep}`)).length).toBeGreaterThan(30);
  });

  for (const file of FILES) {
    it(path.relative(src, file), () => {
      const text = readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => !/^\s*(\/\/|\*)/.test(line)) // comments may mention a value
        .join("\n");
      const found = FIXED.flatMap(({ name, re }) => [...text.matchAll(re)].map((m) => `${name}: ${m[0]}`));
      expect(found).toEqual([]);
    });
  }
});
