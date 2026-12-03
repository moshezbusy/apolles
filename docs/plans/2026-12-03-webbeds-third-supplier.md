# WebBeds (DOTW) as a third supplier

## Owner decision (chat, 2026-12-03)

Go ahead with a direct XML integration with WebBeds (DOTWconnect). Test credentials first, with
B2B rates, for our own platform. Live credentials only after WebBeds has certified the
integration and the owner has approved going live.

This changes the locked line in `CLAUDE.md` section 0 ("Suppliers: Expedia Rapid API and
Hotelbeds ... No other supplier"). `CLAUDE.md` is a guarded file: the owner updates that line.

## What we know (from the emails with Gila Wilson, Head of Sales Israel, 1 to 3 Dec 2026)

- Today the account gets DOTW and SH rates for **B2C** distribution only.
- WebBeds will add **B2B** rates. Condition: B2B and B2C are used strictly apart, or it is a
  breach. Apolles sells to travel agents, so Apolles uses **B2B only**. B2C rates must never
  enter Apolles.
- Direct integration: first new XML credentials, then an internal ticket to their integration
  team, who contact us. No cost. Certification can take long.
- Through Travelgate is possible, but WebBeds prefers a direct integration.
- Spec received: `DOTWconnect.com v4` (July 2026, 18 MB PDF, in her email of 2 Dec, "Integration
  specs"). Read 3 Dec: answers below.
- 3 Dec: we asked for test credentials with B2B rates, the test URL, and whether they need our
  server IP for whitelisting. Waiting for the answer.

## Design (the same road as Hotelbeds)

- **Adapter in the supplier layer**, not in the platform: WebBeds has its own XML API, so it is
  "B" in the layer's `docs/adding-a-supplier.md` (own adapter class, every call through
  `HttpTransport`, error and status tables, `getBooking` by our reference). Credentials only as
  environment variables on the layer's server, never in git, never in chat.
- **Platform:** a third supplier id (`webbeds`); a booking always goes to its own supplier
  through the layer; the admin supplier tag says "WebBeds"; hotels get WebBeds rates only from
  links an admin approved (`SupplierHotelMap.supplier`, as for Hotelbeds); the merge keeps one
  price per room type, board and refundability (the cheapest).
- **B2B only:** the spec has no B2B flag on an offer (its `rateType` is DOTW / dynamic direct /
  dynamic 3rd party), so the separation must come from the account: Apolles uses only credentials
  that give B2B rates. To confirm with WebBeds how B2B is opened (separate credentials or not).

## Answers from the spec (DOTWconnect.com v4, July 2026, 231 pages; read 3 Dec 2026)

1. **Sign in:** every request is XML with `username`, the password as an MD5 hash, a company
   code (`id`), `source` 1 and `product` hotel. POST, `text/xml`, gzip required.
   Test: `https://xmldev.dotwconnect.com/gatewayV4.dotw`. Live: `us.dotwconnect.com`, same path.
2. **IP whitelisting:** yes. Requests are accepted only from the IPs we give them (error 31
   otherwise). We send the supplier layer's server address.
3. **Search:** `searchhotels` by a list of at most 50 DOTW hotel ids per request (their
   recommendation), or by city. Errors 900/901: too many searches per second / per minute; 67: too
   many hotels in a short time. At most 5 rooms per search and booking; up to 4 children a room.
4. **Currency:** given in each request by their internal code; only the currencies opened for
   the account work (error 32). To ask: USD on our account.
5. **Price:** `total` is the whole stay in the requested currency; `totalTaxes` and `totalFee`
   are included in it; `propertyFees` lists each fee with `includedinprice` Yes/No (No = paid at
   the hotel, BP4). `totalMinimumSelling` is a minimum selling price for B2C selling.
6. **Cancellation:** `cancellationRules` with `fromDate`/`toDate` (`YYYY-MM-DD HH:MM:SS`, **no
   time zone: the agency's time zone**), `cancelCharge`, `cancelRestricted` (cannot be cancelled),
   `noShowPolicy`. Non-refundable (APR) rates carry `nonrefundable` yes. Deadlines without an
   offset must go through the layer's `conservativeDeadline`, never shown later than real.
7. **Booking flow:** `searchhotels` (no cancellation policy in V4) -> `getrooms` (all rates with
   policy and `allocationDetails`) -> `getrooms` again **with blocking (mandatory)**, which holds the
   price 3 to 5 minutes -> `confirmbooking`. Supplier cut-off on confirm: 120 seconds.
8. **Our reference:** `customerReference` on `confirmbooking` (max 50 characters), and
   `searchbookings` filters by it (`agentReference`; at least two filters, so together with a
   booking-date range). A timeout on confirm can be checked safely.
9. **Statuses:** 1666 Confirmed, 1667 Cancelled, 1669 Amended Confirmed, 1705 Aborted, 1665 On
   Request, 1668 Amended On Request, 1707 Denied, 1708 Saved. Only 1666 and 1669 are booked; 1665 and
   1668 wait; 1667, 1705 and 1707 are not booked; anything else is "unknown, check".
10. **Cancel:** two steps. `cancelbooking` with `confirm` no returns the charge; the same with
    `confirm` yes and `penaltyApplied` (the exact charge) agrees to it and cancels.
11. **Hotels:** DOTW's own hotel ids. Static content (names, address, rating, photos) from
    `searchhotels` with `noPrice` true, per city. Each DOTW hotel needs an admin-approved link to
    our hotel, as for Hotelbeds.
12. **Payment:** a credit line (error 190 = limit not enough). Rates with `paymentMode` CC need a
    credit card: **we drop those rates** (card data never passes through us).
13. **Certification:** their integration team tests on our test site (staging), or from our XML
    logs. They check these "focus points": minimum stay, nationality and residence, guest name
    format, showing `tariffNotes`, non-refundable rates, minimum selling price (B2C), search by
    hotel ids. No cost.

## What this asks of Apolles (beyond the adapter)

- **Nationality and country of residence are mandatory** on every search and booking
  (`passengerNationality`, `passengerCountryOfResidence`). Decided 3 Dec: a "Guest nationality"
  field in the search, by default the agency's country
  (`docs/decisions/2026-12-03-guest-nationality.md`). Residence: the same value for now.
- **`tariffNotes` must be shown** to the agent before booking (hotel and rate notes).
- **Guest names:** 2 to 25 letters, no spaces or special characters; several first or last names
  are joined ("James Lee" -> "JamesLee").
- **Minimum stay:** ask WebBeds to filter out rates whose minimum stay is longer than the search
  (they offer to), so no screen change is needed.
- **Minimum selling price:** for B2C. To ask WebBeds whether it binds an agency's price to its own
  client in an Apolles quote.

## To ask WebBeds next (after the test credentials)

- USD on our account.
- Filter out minimum-stay rates on their side.
- Does `totalMinimumSelling` apply to agents' quotes to their clients?
- The IP address to whitelist (we send ours).
- How B2B is opened: separate credentials for B2B, or the same account?

## Steps

1. Test credentials and test URL from WebBeds. (Asked 3 Dec.)
2. Read the spec and answer the 13 questions in this file. (Done 3 Dec.)
   Then we ask WebBeds the questions above. (Nationality: decided and built 3 Dec.)
3. The adapter in the supplier layer, test first, with recorded answers from their test system.
4. The platform changes above, test first, through a PR.
5. Certification with their integration team on the test system.
6. The owner approves going live; the owner sets the live credentials on the server.

## Not decided yet

- Whether WebBeds rates also go to the agents' search on staging before certification (they
  would be test rates; the Hotelbeds test rates are shown there today).
