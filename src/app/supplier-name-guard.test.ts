import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// The supplier's name is for admins only (owner decisions 2026-11-23, 2026-12-01 and 2026-12-14,
// docs/plans/2026-12-14-admin-own-search.md). One careless line in an agent page could leak it,
// and nobody reviews a PR after it is opened. This test reads the source: whatever gives the
// supplier's name, or runs or reads the admin's own search (every supplier's prices side by
// side), may be used only by the admin pages.

const srcDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "generated" ? [] : sourceFiles(full);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

const rel = (file: string) => path.relative(srcDir, file).split(path.sep).join("/");

// What only admin code may use, and the files that define it.
const OWN_SEARCH = "server/admin/own-search.ts";
const ADMIN_ONLY: { word: RegExp; definedIn: string[] }[] = [
  { word: /\bsupplierLabel\b/, definedIn: ["server/supplier/label.ts"] },
  { word: /\bSupplierTag\b/, definedIn: ["components/SupplierTag.tsx"] },
  { word: /\bsearchSuppliers\b/, definedIn: ["server/supplier/index.ts", OWN_SEARCH] },
  { word: /\brunAdminSearch\b/, definedIn: [OWN_SEARCH] },
  { word: /\bgetAdminSearch\b/, definedIn: [OWN_SEARCH] },
  { word: /\blistAdminSearches\b/, definedIn: [OWN_SEARCH] },
  { word: /\blistAdminSearchHotels\b/, definedIn: [OWN_SEARCH] },
  { word: /\bgetAdminSearchHotel\b/, definedIn: [OWN_SEARCH] },
];

describe("the supplier's name stays on admin screens", () => {
  const files = sourceFiles(srcDir).map((file) => ({ name: rel(file), source: readFileSync(file, "utf8") }));

  it("only admin pages ask for the supplier's name or run or read the admin's own search", () => {
    const misuse: string[] = [];
    for (const { word, definedIn } of ADMIN_ONLY) {
      for (const { name, source } of files) {
        if (definedIn.includes(name) || name.startsWith("app/admin/")) continue;
        if (word.test(source)) misuse.push(`${name}: ${word.source}`);
      }
    }
    expect(misuse).toEqual([]);
  });

  it("every admin page that shows it checks the admin session", () => {
    const pages = files.filter(({ name, source }) => name.startsWith("app/admin/") && ADMIN_ONLY.some(({ word }) => word.test(source)));
    expect(pages.length).toBeGreaterThanOrEqual(4);
    for (const { name, source } of pages) expect(source, name).toMatch(/await requireAdmin\(\)/);
  });

  it("no browser-side file and no agent or client page names a supplier", () => {
    const named: string[] = [];
    for (const { name, source } of files) {
      const browserSide = /^\s*"use client";/.test(source);
      const agentOrClient = name.startsWith("app/(agent)/") || name.startsWith("app/q/");
      if (!browserSide && !agentOrClient) continue;
      // Comments may explain the rule; code and text may not carry the names.
      const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");
      if (/Hotelbeds|hotelbeds|TBO|\btbo\b|Expedia(?!'s requirements)|"expedia"|>Fake</.test(code)) named.push(name);
    }
    expect(named).toEqual([]);
  });
});
