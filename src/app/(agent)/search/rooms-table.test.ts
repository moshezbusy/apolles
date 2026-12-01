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

  it("the same room named a little differently by two suppliers is one room type, under the first name", () => {
    const groups = groupByRoomType([offer("Deluxe Room, King", "a", ["1 King Bed"]), offer("DELUXE KING ROOM", "b", ["1 King Bed"])]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.name).toBe("Deluxe Room, King");
  });

  it("the bed options of a room type are listed once each", () => {
    const groups = groupByRoomType([offer("Twin Room", "a", ["1 King Bed", "2 Twin Beds"]), offer("Twin Room", "b", ["2 Twin Beds", "1 king bed"])]);
    expect(groups[0]?.beds).toEqual(["1 King Bed", "2 Twin Beds"]);
  });

  it("a name with nothing to match on is still its own room type", () => {
    const groups = groupByRoomType([offer("Room", "a", []), offer("Suite", "b", []), offer("Room", "c", []), offer("The", "d", [])]);
    expect(groups.map((g) => [g.name, g.offers.length])).toEqual([
      ["Room", 2],
      ["Suite", 1],
      ["The", 1],
    ]);
  });
});
