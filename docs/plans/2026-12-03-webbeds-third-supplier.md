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
  specs"). Not read yet.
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
- **B2B only:** if the API marks the rate type on each offer, an offer that is not B2B is dropped
  and logged.

## Questions the spec must answer (fill in when the spec is read)

1. How we sign in (user, password hash, company code?) and the test URL.
2. IP whitelisting: which address, and for test too?
3. Search: by hotel codes or by city? How many hotels per call? Rate limits.
4. Currency: can we get USD? (Production keeps USD rates only, as for the others.)
5. Price: is the total for the whole stay, taxes included? Fees paid at the hotel?
6. Cancellation policy: format, time zone, and is a deadline always given?
7. Booking flow: one step, or block then confirm? How long is a price kept?
8. Our own reference on the booking, and a lookup by it (required: it is what makes a timeout
   on "book" safe, so we never book twice).
9. Booking statuses, and which of them are final.
10. Cancel: the call, the answer, and the charge.
11. Hotel codes and static content (names, photos), for mapping to our hotel list.
12. Payment: credit line or prepayment? Any card data? (Card data never passes through us.)
13. Certification: what they test, and what evidence they want (the layer's audit log).

## Steps

1. Test credentials and test URL from WebBeds. (Asked 3 Dec.)
2. Read the spec; answer the 13 questions above in this file.
3. The adapter in the supplier layer, test first, with recorded answers from their test system.
4. The platform changes above, test first, through a PR.
5. Certification with their integration team on the test system.
6. The owner approves going live; the owner sets the live credentials on the server.

## Not decided yet

- Whether WebBeds rates also go to the agents' search on staging before certification (they
  would be test rates; the Hotelbeds test rates are shown there today).
