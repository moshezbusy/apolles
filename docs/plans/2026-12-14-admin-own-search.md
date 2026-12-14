# Admin's own search: every supplier's price side by side

Owner decision 2026-12-14 (in chat), replacing the decision of 2026-12-01
(`docs/plans/2026-12-01-admin-supplier-tag-and-search-screens.md`, the read-only view of
agents' searches):

> Admin searches by himself, without booking. In each room, see each supplier's price side by
> side (also those that lost in the merge), who won, and per supplier: response time, error or
> timeout, number of hotels and rooms, and a link to the calls in the supplier log. Admin
> searches are kept in a list with history. Agents see no change at all.

Owner answers in the same chat: the old screen (agents' searches, last 30 minutes) is removed;
an admin search is kept 90 days.

## What the admin gets

1. **Search** tab (`/admin/search`, replaces "Searches"). A form: destination or hotel (the same
   picker as agents, fed by an admin-only suggestion route), check-in, check-out, adults,
   children's ages, the point of sale (the country an agency would be in; it sets Expedia's
   prices) and the guests' nationality. One room: Hotelbeds takes one room only, and several
   rooms are only on in the demo.
2. Under the form, the **history**: every admin search, newest first, 50 a page: when, which
   admin, where, dates, guests, and per supplier "ok / error / timeout". Kept 90 days.
3. **Result** (`/admin/search/[id]`): one line per supplier: response time, outcome (ok,
   timeout, refused, error, not asked), hotels priced, rooms (rates) offered, and a link to
   that search's calls in the supplier log. Then the hotels (50 a page) with each supplier's
   cheapest price and which supplier the agent would see as cheapest.
4. **Hotel** (`/admin/search/[id]/hotels/[propertyId]`): one row per room (room type, board,
   free cancellation or not: the same grouping the merge uses), one column per supplier with
   its price (and "+ N more rates" when it has several), and who won. A room only one supplier
   has says so. Nothing on these pages can be booked: no price-check tokens are kept.

## How it works

- `src/server/admin/own-search.ts`: `runAdminSearch(admin, input)`. Zod (strict) checks the
  input; a rate limit of 10 searches a minute per admin (each search asks every supplier for up
  to 250 hotels). The candidates are the destination's first 250 hotels in the agents' order
  (the same query as `startSearch`), or the one hotel.
- Each supplier is asked on its own, at the same time, with the same question
  (`searchSuppliers()` in `src/server/supplier/index.ts` gives the main supplier and, when
  `SUPPLIERS` names it, Hotelbeds; `supplierAdapter()` for agents is not touched). Time is
  measured around each call; a failure is caught and recorded as timeout / refused / error. A
  supplier never fails the whole admin search.
- Who wins: the merge rule itself (`mergeOffers` in `src/server/supplier/multi.ts`) is run on
  the offers, so "won" here is exactly what an agent's search would keep.
- Stored: `AdminSearch` (who, when, the question, per-supplier stats) and `AdminSearchHotel`
  (one row per hotel: name, city, order, a compact list of rates: supplier, room, board, free
  cancellation, total, won or not). No tokens, no guest names.
- Supplier log link: `SupplierCallLog.searchRef` (new, indexed). The admin search passes its id
  in the supplier context (`logRef`); the Expedia client and the supplier layer client write it.
  Agents' calls leave it empty. The supplier log gets a filter `?search=<id>`.
- 90 days: the daily cleanup deletes admin searches older than 90 days, in batches (their hotel
  rows go with them).

## Removed (the 2026-12-01 screen)

`/admin/searches` and its pages, `src/server/admin/searches.ts`, `getHotelOffersForAdmin`,
`listResults`' `withSupplier`, and the `supplierName` / `supplierOf` inputs of the agent's
result card and rooms table (only the old admin pages passed them). `supplierLabel` and
`SupplierTag` stay (admin bookings use them). The guard test
(`src/app/supplier-name-guard.test.ts`) is kept and pointed at the new names.

## Agents: no change

The agent search code path, pages and HTML are unchanged. Proof: the existing agent search and
page tests pass unchanged; the guard test still fails if an agent page or a browser file names a
supplier; a new test checks that an agent search writes no `searchRef`.

## Tests first

- own-search service: two suppliers priced, one times out, one refused; who wins matches
  `mergeOffers`; counts; rate limit; bad input; one hotel; no tokens stored; history paging;
  90-day cleanup (a search exactly 90 days old stays).
- supplier clients write `searchRef` from the context; supplier log filters by it.
- pages: admin only (agents get "not found"/redirect), side-by-side table, winner, log link,
  history list, no hard-coded colours (admin colour test).
- old pages gone; guard test updated.

## After review (independent code and security review, 2026-12-14)

No security issues found (every page, the action and the route check the admin first; strict
input; no tokens stored). Fixed:

- When the main supplier fails, an agent's search fails as a whole, so no rate is marked as what
  agents see, and both pages say so in a red note.
- The winner is decided exactly as the agents' search does: merge on the suppliers' answers as
  given, then drop rates not priced for the rooms (`pricedForRooms`, now exported from search.ts).
  A room no agent would see says "Not shown".
- Each supplier shows how many calls it logged for the search ("Calls (n)"): "OK" with 0 calls
  means the supplier was not asked (for Hotelbeds: no hotel of the destination is mapped).
- Prices show the stored currency, not a fixed USD.
- `supplierContextFrom` (agents) is tested never to set `logRef`.

Left as is: an HTTP 429 from the supplier layer shows as "Refused" (the layer's own
classification); the new `searchRef` index is a plain index (built at deploy; the 90-day log is
small, so the short write lock is accepted).
