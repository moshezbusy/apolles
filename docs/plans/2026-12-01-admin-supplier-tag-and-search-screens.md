# Admin-only supplier tag, and clearer search results and hotel rooms screens

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this
> plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

## Owner decision (chat, 2026-12-01)

Moshe approved the changes below in chat on 2026-12-01. They change screens 08 and 09 and the
admin booking screens, and they change two earlier rules. Recording them in the approved spec
(`docs/specs/approved/`, guarded) is the owner's action.

1. **Admin-only supplier tag.** The supplier's name (Expedia / Hotelbeds / Fake) is shown next to
   every rate on the search results and the hotel rooms screens, and on the admin booking list and
   the admin booking page. Only for Admin users. Agents and client quote pages never see it (the
   2026-11-23 rule stays for them). The server decides from the session role, never from a client
   flag.
2. **How an admin sees a search** (asked in chat on 2026-12-01, because an admin cannot open the
   agent search pages and has no agency to search for). Moshe chose: **the admin opens an agent's
   search to look at it only.** A new admin screen lists the searches of the last 30 minutes (a
   search is kept that long); the admin opens one read-only, with the supplier tag and without
   "Book" or "Add to quote". An admin still cannot search or book.
3. **Search results screen (08):** stars right next to the hotel name; one short line with the
   board and the cancellation of the room shown; the "Free cancellation on other rooms" badge is
   removed; the price block is the price and one line; one "Book this room" button and one
   "Add to quote" button with a menu (an existing quote, or a new one).
4. **Hotel rooms screen (09):** rates grouped by room type (one header per room type with its name
   and its bed options once), compact rate rows: board | cancellation | price (with the room and
   taxes breakdown) | actions. The board column is always there. "Book" and one "Add to quote" menu.

### Rules this changes, said plainly

- **GR1 / spec section 2, point 6** ("the supplier is not shown to agents or clients, and Expedia's
  name or logo does not appear"). From now on the names "Expedia", "Hotelbeds" and "Fake" appear as
  text on admin-only screens. Agents and clients still never see them. No logo anywhere. Expedia's
  GR1 is about what agents and travellers see; if Expedia reviews the admin screens too, the owner
  can ask for the tag to say "Main supplier" instead.
- **Plan 8f** ("nothing listed, nothing shown; never 'Room only', we cannot know that"). On screens
  08 and 09 only, a rate whose supplier names no meal is now labelled **Room only**, because the
  board column must always show something. It is the same rule the two-supplier merge already uses
  (`boardKey` in `src/server/supplier/multi.ts`). Every other screen keeps plan 8f.
- **BP4 still wins over "one line":** when something is paid at the hotel, the results card adds
  the short line "More to pay at the property" under the price line. Expedia requires it.

### Not in this change

Prices, bookings, supplier calls and the supplier merge are not touched. No new role. No new
package. No database change (`SearchSnapshot` already has an index on `expiresAt`).

---

**Goal:** show the supplier to admins only, and make screens 08 and 09 quicker to read.

**Architecture:** the two search screens are split into shared view pieces
(`result-card.tsx`, `rooms-table.tsx`) that draw a supplier tag only when a name is handed to
them. The agent pages (`requireAgent`) never hand one. New admin pages under `/admin/searches`
(`requireAdmin`) read the same stored search without the agency scope and hand the name. The
name itself comes from one server-only function.

**Tech stack:** Next.js 16 server components, React 19, Tailwind 4 with the tokens in
`src/app/globals.css` and the classes in `src/components/ui.ts`, Prisma, Vitest.

**Spec:** this file, section "Owner decision".

## Global constraints

- Money is integer minor units; amounts are printed with `formatMinor` / `money` only.
- No new colours, fonts or sizes: only the tokens in `globals.css`, the classes in `ui.ts`, and
  values these two screens already use. The menu looks like the header menus
  (`details[data-menu="nav"]`, closed by `MenuCloser`).
- No em dash or en dash in any text. Sentence case. Buttons are verb plus noun.
- Every `<td>` has `data-label`; every body `<tr>` uses the shared row style (`ui.test.ts`).
- The supplier's name is never in a `"use client"` file, never in a prop of a client component,
  and never in a page that calls `requireAgent`.
- Every admin page calls `requireAdmin()` itself. Admin search pages have no form that changes
  anything.

## Review focus

1. A Hotelbeds rate in an agent's search: the agent's results and rooms HTML must not contain
   "Hotelbeds", "Expedia" or "Fake" (tests in tasks 3 and 4).
2. An agent session opening `/admin/searches/...`: redirected, nothing rendered (task 5).
3. An admin opening a search id that does not exist, or one that expired: not found, or the
   "expired" notice, never another agency's stale data by accident (task 5).
4. A rate with two bed types under a shared room header: the bed sent with "Book" and with
   "Add to quote" is that rate's own bed id (task 4).
5. A menu opening next to the last row or card: it is not cut off by a rounded container
   (looked at in the browser, task 6).

## File structure

| File | Responsibility |
|---|---|
| `src/server/supplier/label.ts` (new) | `supplierLabel()`: the supplier's name for admins. Server only. |
| `src/components/SupplierTag.tsx` (new) | The small tag. Server component. |
| `src/app/(agent)/_components/rate-text.ts` | adds `boardLabel()` |
| `src/app/(agent)/_components/hotel-info.tsx` | `PriceDetails` gets a `compact` form for a rate row |
| `src/app/(agent)/quotes/add-to-quote.tsx` | one button with a menu |
| `src/app/(agent)/search/result-card.tsx` (new) | one hotel card of screen 08 |
| `src/app/(agent)/search/rooms-table.tsx` (new) | the grouped rates table of screen 09 |
| `src/app/(agent)/search/[id]/page.tsx`, `.../hotels/[propertyId]/page.tsx` | use the two pieces, with actions, without a supplier |
| `src/server/search/search.ts` | `listResults(..., { withSupplier })`, `getHotelOffersForAdmin()` |
| `src/server/admin/searches.ts` (new) | `listLiveSearches()`, `searchForAdmin()` |
| `src/app/admin/searches/{layout,page}.tsx`, `[id]/page.tsx`, `[id]/hotels/[propertyId]/page.tsx` (new) | the admin's read-only view |
| `src/components/AdminHeader.tsx` | tab "Searches" |
| `src/server/admin/bookings.ts`, `src/app/admin/bookings/page.tsx`, `[id]/page.tsx` | supplier on the list and the page |

## Tasks

### Task 1: the supplier's name and the tag

**Files:** create `src/server/supplier/label.ts`, `src/server/supplier/label.test.ts`,
`src/components/SupplierTag.tsx`.

**Produces:**
- `supplierLabel(supplier: string | null | undefined): "Expedia" | "Hotelbeds" | "Fake"`:
  `"hotelbeds"` gives `"Hotelbeds"`; anything else is the main supplier: `"Fake"` while
  `isDemoSupplier()`, else `"Expedia"`.
- `<SupplierTag name={string} />`: a `<span data-supplier-tag>` with the name and
  `title="Supplier (admins only)"`.

- [ ] Test first (`label.test.ts`): hotelbeds in any mode is "Hotelbeds"; "expedia", `null` and
  `undefined` are "Fake" with `SUPPLIER_MODE=fake` and "Expedia" with it unset.
- [ ] Run it, see it fail, implement, see it pass, commit.

### Task 2: board label and the compact price

**Files:** modify `src/app/(agent)/_components/rate-text.ts`, `rate-text.test.ts`,
`src/app/(agent)/_components/hotel-info.tsx`.

**Produces:**
- `boardLabel(amenities: readonly string[]): string` from `boardKey`: AI "All inclusive",
  FB "Full board", HB "Half board", BB "Breakfast", RO "Room only".
- `PriceDetails({ price, stay, compact? })`: with `compact` the total is smaller and the
  "Total for ..." line is left out (the column header and the row label say it); the lines and
  the "Paid at the property" box stay.

- [ ] Test first: `boardLabel([])` is "Room only"; `["Breakfast buffet", "Free WiFi"]` is
  "Breakfast"; `["All inclusive"]`, `["Half board"]`, `["Full board"]` give their names.
- [ ] Implement, run, commit.

### Task 3: results card, and "Add to quote" as one menu

**Files:** create `src/app/(agent)/search/result-card.tsx`; modify
`src/app/(agent)/quotes/add-to-quote.tsx`, `src/app/(agent)/search/[id]/page.tsx`,
`src/app/search-pages.test.tsx`.

**Produces:**
- `ResultCard({ hotel, href, stay, now, supplierName?, children? })`: `children` are the
  actions; with none and no `hotel.best` the agent page passes "View rooms".
- `AddToQuote` (same props as today): a `details[data-menu="nav"]` whose summary is the one
  "Add to quote" button; inside, one button per quote (`data-quote-id`) and "New quote". A choice
  sends the rate's own form with that quote (`withQuote` in `quotes/quote-choice.ts`). The quote
  the agent came from, or just added to, is first and marked "Current".
  (As built: a submit button cannot carry the quote, because React takes over the `name` of a
  button whose `formAction` is a function, so the choice is sent from the browser's script.)

- [ ] Tests first, in "results page (screen 08)":
  - stars sit in the hotel's `<h3>`;
  - the card has one line with the board and the cancellation: `Room only` and `Non-refundable`
    for the fake supplier's cheapest rate;
  - "Free cancellation on other rooms" and "Free cancellation available" are gone (replaces the
    badge test);
  - the price block says `Total for 2 nights, 2 adults, 1 child, taxes included` and no "from";
  - exactly one `Add to quote` per card, with `name="quoteId" value="new"` in its menu and no
    `<select name="quoteId"`;
  - with a stored offer marked `supplier: "hotelbeds"`, the agent's HTML has none of
    "Hotelbeds", "Expedia", "Fake", `data-supplier-tag`.
- [ ] Run, see them fail, implement, run the whole file, commit.

### Task 4: hotel rooms table grouped by room type

**Files:** create `src/app/(agent)/search/rooms-table.tsx`; modify
`src/app/(agent)/search/[id]/hotels/[propertyId]/page.tsx`, `src/app/search-pages.test.tsx`.

**Produces:**
- `groupByRoomType(offers: Offer[]): { key: string; name: string; beds: string[]; offers: Offer[] }[]`:
  a room type is a room name (case, accents, punctuation and spaces aside); groups in the order
  of their first offer (the offers come sorted by price); `beds` is every bed description of the
  group, once each. (As built after review: the looser `roomTypeKey` of the supplier merge is not
  used here, because it would put "1 King and 2 Twin" and "2 King and 1 Twin" under one header.)
- `RoomsTable({ groups, stay, now, supplierOf?, renderActions? })`: one `<tbody>` per room type
  with a header row (`<th scope="rowgroup">`: name, beds joined with " or ", "Bed type is a request
  and not guaranteed."), then one row per rate: Board | Cancellation | Price | actions. With
  `supplierOf` a "Supplier" column is added; with no `renderActions` there is no actions column.
- The agent page's actions for a rate: a bed `<select name="b">` only when the rate has more than
  one bed type, "Book room", and `AddToQuote`. A rate with one bed type in a room type that has
  several says its own bed on its row. Each rate's form id is its place in the table
  (`book-rate-N`), never built from supplier ids.

- [ ] Tests first, in "hotel page (screen 09)":
  - a "Board" column header, and "Room only" and "Breakfast" in rows;
  - a room type with two rates has its name once in a header row;
  - "Bed type is a request and not guaranteed" once for each room type, not for each rate;
  - the two-bed rate sends its own bed ids (`<select name="b"` with both);
  - agent HTML with a Hotelbeds-marked offer has no supplier name;
  - the existing checks (AP1, AP2, BP3, BP4, BP5, the `r` value, no token) still hold.
- [ ] `groupByRoomType` unit test in `src/app/(agent)/search/rooms-table.test.ts`.
- [ ] Run, fail, implement, run the whole file, commit.

### Task 5: the admin's read-only view of a search

**Files:** create `src/server/admin/searches.ts` (tested in `src/app/admin-search-pages.test.tsx`),
`src/app/admin/searches/layout.tsx`, `page.tsx`, `[id]/page.tsx`,
`[id]/hotels/[propertyId]/page.tsx`, `src/app/admin-search-pages.test.tsx`; modify
`src/server/search/search.ts`, `src/components/AdminHeader.tsx`.

**Produces:**
- `listLiveSearches(opts: { cursor?: string }, now?: Date)`: searches with `expiresAt > now`,
  newest first, 50 a page, each with the agency's name, the agent's email, the destination's (or
  hotel's) name, dates, guests and when it ran. Destination names in one query.
- `searchForAdmin(id: string): Promise<{ agencyId: string; agencyName: string; agentEmail: string } | null>`.
- `listResults(agencyId, snapshotId, opts, now, view?: { withSupplier?: boolean })`: with it,
  `best.supplier` is set; without it, as today (never there).
- `getHotelOffersForAdmin(adminUserId, agencyId, snapshotId, propertyId, now?, deps?)`: the same
  read as `getHotelOffers`, limited by the admin's own "hotel" limit only (an admin never uses up
  an agency's limit).

- [ ] Tests first:
  - `listResults` without the view has no `supplier` key in `best.offer` or `best`; with it,
    `best.supplier` is `"hotelbeds"` for a marked offer;
  - `listLiveSearches` leaves out expired searches and pages;
  - admin results and rooms pages show `Hotelbeds` and `Fake` tags, no "Book", no
    "Add to quote", no `<form`;
  - each admin search page rejects when `requireAdmin` rejects;
  - an unknown id is not found; an expired one says the prices expired.
- [ ] Run, fail, implement, run, commit.

### Task 6: supplier on the admin booking list and page; look at every screen

**Files:** modify `src/server/admin/bookings.ts`, `src/app/admin/bookings/page.tsx`,
`src/app/admin/bookings/[id]/page.tsx`, `src/app/admin-booking-pages.test.tsx`.

- [ ] Tests first: the list has a "Supplier" column with `Hotelbeds` for a Hotelbeds booking and
  the main supplier's name otherwise; the page has a "Supplier" row. An agent's booking page
  (`booking-pages.test.tsx`) does not contain "Hotelbeds".
- [ ] Implement, run, commit.
- [ ] Run the app locally (fake supplier, demo data) and look at screens 08, 09, the admin
  search pages and the admin booking pages at 1440 and 390 wide. Fix what looks wrong.
- [ ] `pnpm typecheck && pnpm lint && pnpm test && pnpm build`, then code review,
  `differential-review` and the security review (this touches authorization), then the PR.

## After review (2026-12-01)

Two reviews (code, and security) found nothing serious. Fixed from them: the menu no longer runs
off a phone screen; two rows that added to two quotes no longer fight over the page address; each
form has its own id; a row says its own bed when its room type has several; a meal the board
names do not cover (dinner, lunch) is shown in the supplier's words, not as "Room only"; the
"Total for ..." line is back on a phone; `boardKey` and `roomTypeKey` moved to
`src/lib/room-match.ts` (no change in what they do); and `src/app/supplier-name-guard.test.ts`
reads the source so that only admin pages can ask for the supplier's name.

## Not verified by this plan

- The browser tests in `e2e/` are not run by CI and were already out of date on `main` (they
  click a "View rooms" link the results page has not had for a while). They were not run.

- Whether Expedia's site review looks at admin screens (GR1, above).
- Hotelbeds rates on a developer machine: they exist only on staging, so the "after" pictures
  are taken there.
