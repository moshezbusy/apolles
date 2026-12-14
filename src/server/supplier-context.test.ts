import { describe, expect, it } from "vitest";
import { supplierContextFrom } from "./supplier-context";

describe("supplierContextFrom", () => {
  // Agents' supplier calls are never tagged as an admin search (docs/plans/2026-12-14-admin-own-search.md):
  // only the admin's own search adds logRef, so an agent's calls keep searchRef empty in the log.
  it("gives the caller's IP and browser and never an admin search reference", () => {
    const context = supplierContextFrom(new Headers({ "user-agent": "Mozilla/5.0", "x-forwarded-for": "203.0.113.9", "x-log-ref": "spoofed" }));
    expect(context).not.toHaveProperty("logRef");
    expect(Object.keys(context).every((key) => key === "customerIp" || key === "userAgent")).toBe(true);
    expect(context.userAgent).toBe("Mozilla/5.0");
  });
});
