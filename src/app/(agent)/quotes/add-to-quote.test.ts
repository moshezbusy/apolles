import { describe, expect, it } from "vitest";
import { withQuote } from "./quote-choice";

// What a choice in the "Add to quote" menu sends: the rate's own form (the search, the hotel, the
// rate and the bed chosen in that row), plus the quote chosen in the menu.
describe("a choice in the Add to quote menu", () => {
  const rateForm = () => {
    const data = new FormData();
    data.set("s", "snap-1");
    data.set("p", "hotel-1");
    data.set("r", "room-1~rate-1");
    data.set("b", "bg-twin");
    return data;
  };

  it("sends the rate's own fields with the chosen quote", () => {
    expect(Object.fromEntries(withQuote(rateForm(), "quote-9"))).toEqual({ s: "snap-1", p: "hotel-1", r: "room-1~rate-1", b: "bg-twin", quoteId: "quote-9" });
    expect(withQuote(rateForm(), "new").get("quoteId")).toBe("new");
  });

  it("a quote already in the form is replaced, never sent twice", () => {
    const data = rateForm();
    data.append("quoteId", "old");
    expect(withQuote(data, "quote-9").getAll("quoteId")).toEqual(["quote-9"]);
  });

  it("does not change the form's own data", () => {
    const data = rateForm();
    withQuote(data, "quote-9");
    expect(data.has("quoteId")).toBe(false);
  });
});
