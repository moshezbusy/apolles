# Admin search that looks like the agent's (owner request 2026-12-25)

Owner: "isn't it better for the search to be the same as what the client sees, only with all the additions and extra information the admin can see?" Answer: yes.

## What changes

- **Results** (`/admin/search/[id]`):
  - The supplier table stays at the top.
  - The hotels become the agents' own cards (ResultCard): photo, stars, area, free-cancellation tag, and the price an agent pays.
  - Under each card, an admin strip shows each supplier's "from" price, how many rates it has, and who wins.
- **A hotel** (`/admin/search/[id]/hotels/[propertyId]`):
  - The agents' header (photo, stars, address from the content cache only, no live call) and the agents' rooms table (RoomsTable).
  - The table shows the rates the merge keeps: what an agent sees.
  - Under each rate, a full-width admin strip shows:
    - which supplier it is and whether it wins;
    - every supplier's price for that same room, the losers too;
    - net + Apolles service charge = what the agent pays;
    - the supplier's room, rate and bed codes.
  - Taxes, pay-at-hotel and the full cancellation policy are already in the agents' table.
  - Rates the merge drops for a room no supplier wins (e.g. the main supplier failed) are listed in a second table, "Not shown to agents", with the same strip.
- **Agency picker** (`?agency=`): the price an agent pays.
  - It is "Default rule" (the platform default) or any agency that has its own rule. Each choice is a price an agent really sees.
  - The rule is read on the server; the choice is only an id, checked against a safe pattern.
- **Stored per rate:** the full price breakdown, cancellation penalties, non-refundable dates, refundable flag, room id, rate id and bed descriptions/ids.
  - Never the price-check token: nothing here can be booked, and there is no book button.
  - Searches saved before this keep working with what they stored; their rates are listed without the agents' table.

## Out of scope

- Booking from the admin search.
- More than one room.
- Agents see no change.

## Steps

1. Tests first in `own-search.test.ts`: stored detail, the hotel view (offers per supplier, kept or not, old rows), the cards page (best offer, stars, photo from the cache).
2. `own-search.ts`: store the detail; read it back strictly (a damaged row reads as nothing).
3. `RoomsTable`: optional `renderBelow` row (agents' pages do not pass it).
4. Pages: results with ResultCard + strip; hotel with header, RoomsTable + strip, agency picker.
5. Verify (typecheck, lint, tests, build), review, PR.
