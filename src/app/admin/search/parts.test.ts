import { describe, expect, it } from "vitest";
import { chargeChoices, pickCharge } from "./parts";

// The admin's search shows what an agent pays with the Apolles service charge of the agency the
// admin picks (2026-12-25): the default rule, or one agency with its own rule.
describe("the service charge picker of the admin's search", () => {
  const settings = {
    default: { type: "PERCENT" as const, value: 500 },
    agencies: [{ agencyId: "ag1", name: "Sun Travel", rule: { type: "FIXED" as const, value: 1_500 } }],
  };

  it("lists the default first, then each agency with its own rule, each with its rule", () => {
    expect(chargeChoices(settings).map((c) => [c.id, c.label])).toEqual([
      ["default", "Default rule (5%)"],
      ["ag1", "Sun Travel (USD 15.00 per room)"],
    ]);
  });

  it("picks the agency named in the address; anything else is the default", () => {
    const choices = chargeChoices(settings);
    expect(pickCharge(choices, "ag1").rule).toEqual({ type: "FIXED", value: 1_500 });
    expect(pickCharge(choices, ["ag1", "default"]).id).toBe("ag1");
    for (const raw of [undefined, "", "nope", "ag1 ", ["x"]]) expect(pickCharge(choices, raw).id).toBe("default");
  });
});
