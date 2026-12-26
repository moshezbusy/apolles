import { afterEach, describe, expect, it, vi } from "vitest";
import { supplierLabel } from "./label";

describe("the supplier's name for admins", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("Hotelbeds is Hotelbeds, whatever the main supplier is", () => {
    vi.stubEnv("SUPPLIER_MODE", "fake");
    expect(supplierLabel("hotelbeds")).toBe("Hotelbeds");
    vi.stubEnv("SUPPLIER_MODE", "");
    expect(supplierLabel("hotelbeds")).toBe("Hotelbeds");
  });

  it("the main supplier is Fake while the fake supplier is on, else Expedia (also for rows with no supplier)", () => {
    vi.stubEnv("SUPPLIER_MODE", "fake");
    for (const value of ["expedia", null, undefined, ""]) expect(supplierLabel(value)).toBe("Fake");
    vi.stubEnv("SUPPLIER_MODE", "");
    for (const value of ["expedia", null, undefined, ""]) expect(supplierLabel(value)).toBe("Expedia");
  });

  it("TBO is TBO, whatever the main supplier is", () => {
    for (const mode of ["fake", ""]) {
      vi.stubEnv("SUPPLIER_MODE", mode);
      expect(supplierLabel("tbo")).toBe("TBO");
    }
  });

  it("a name it does not know is never printed as it is", () => {
    vi.stubEnv("SUPPLIER_MODE", "");
    expect(supplierLabel("<b>other</b>")).toBe("Expedia");
  });
});
