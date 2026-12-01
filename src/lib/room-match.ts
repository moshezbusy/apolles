// How a room type and a board (meal plan) are recognised from a supplier's own words. Pure (no
// server code), so the two-supplier merge (src/server/supplier/multi.ts) and the search screens
// (the board label, the room groups of screen 09) share one rule and never disagree.

const STOP_WORDS = new Set(["room", "rooms", "the", "a", "an", "with", "and", "of"]);

// A room type's name, normalised: case, accents, punctuation, word order and the word "room"
// do not count.
export function roomTypeKey(name: string): string {
  const words = name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((word) => word !== "" && !STOP_WORDS.has(word));
  return [...new Set(words)].sort().join(" ");
}

// The board, by the words of what the rate includes. Nothing about a meal is "RO" (room only).
export function boardKey(amenities: string[]): string {
  const text = amenities.join(" ").toLowerCase();
  if (text.includes("all inclusive") || text.includes("all-inclusive")) return "AI";
  if (text.includes("full board")) return "FB";
  if (text.includes("half board")) return "HB";
  if (text.includes("breakfast")) return "BB";
  return "RO";
}
