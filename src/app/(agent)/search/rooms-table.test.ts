import { describe, expect, it } from "vitest";
import type { Offer } from "@/server/supplier/types";
import { groupByRoomType } from "./rooms-table";

const price = { total: { minor: 100, currency: "USD" }, lines: [], dueAtProperty: [], dueAtPropertyTotal: null, nights: 1 };

function offer(roomName: string, rateId: string, beds: string[]): Offer {
  return {
    propertyId: "1",
    roomId: rateId,
    roomName,
    rateId,
    refundable: false,
    bedGroups: beds.map((description, i) => ({ id: `${rateId}-${i}`, description, priceCheckToken: "t" })),
    cancelPenalties: [],
    nonrefundableDateRanges: [],
    amenities: [],
    price,
    roomPrices: [price],
  };
}

describe("room types of a hotel's rates (screen 09)", () => {
  it("rates of the same room type come together, in the order the rates were given", () => {
    const groups = groupByRoomType([offer("Deluxe King Room", "a", ["1 King Bed"]), offer("Family Suite", "b", ["2 Queen Beds"]), offer("Deluxe King Room", "c", ["1 King Bed"])]);
    expect(groups.map((g) => [g.name, g.offers.map((o) => o.rateId)])).toEqual([
      ["Deluxe King Room", ["a", "c"]],
      ["Family Suite", ["b"]],
    ]);
  });

  it("only the same name is the same room type: case, accents and punctuation do not count, different words or word order do", () => {
    const groups = groupByRoomType([
      offer("Deluxe King Room", "a", ["1 King Bed"]),
      offer("DELUXE  KING ROOM.", "b", ["1 King Bed"]),
      offer("Deluxe Room, King", "c", ["1 King Bed"]),
      offer("Family Room, 1 King and 2 Twin", "d", []),
      offer("Family Room, 2 King and 1 Twin", "e", []),
    ]);
    expect(groups.map((g) => [g.name, g.offers.map((o) => o.rateId)])).toEqual([
      ["Deluxe King Room", ["a", "b"]],
      ["Deluxe Room, King", ["c"]],
      ["Family Room, 1 King and 2 Twin", ["d"]],
      ["Family Room, 2 King and 1 Twin", ["e"]],
    ]);
  });

  it("the bed options of a room type are listed once each", () => {
    const groups = groupByRoomType([offer("Twin Room", "a", ["1 King Bed", "2 Twin Beds"]), offer("Twin Room", "b", ["2 Twin Beds", "1 king bed"])]);
    expect(groups[0]?.beds).toEqual(["1 King Bed", "2 Twin Beds"]);
  });

  it("a name with no letters or digits is still its own room type", () => {
    const groups = groupByRoomType([offer("***", "a", []), offer("Suite", "b", []), offer("***", "c", []), offer("---", "d", [])]);
    expect(groups.map((g) => [g.name, g.offers.length])).toEqual([
      ["***", 2],
      ["Suite", 1],
      ["---", 1],
    ]);
  });
});
