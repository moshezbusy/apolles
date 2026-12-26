# Apolles service charge per agency (owner decision 2026-12-25)

## What the owner asked

"צריכה להיות הגדרה כמה מרקאפ כל סוכן רואה". He chose **an Apolles profit per agency**:

- The admin sets a **default for every agency** and, when wanted, a **different value for one agency**.
- The value is a percent of the supplier price, or a fixed USD amount per room.
- The agency sees and pays the supplier price plus this addition. The addition is Apolles' profit.
- It **starts at 0%**. Expedia BP5 allows an addition only with Expedia's approval (a waiver), and
  only on a separate line that clearly says Apolles charges it. Until the owner raises it, every
  screen stays exactly as today.
- On cancellation (owner's answer, 2026-12-25), **the addition is refunded the same way as the
  supplier price**: a full refund returns all of it; when the supplier keeps a share as a penalty,
  Apolles keeps the same share of its addition.

The spec (`docs/specs/approved/2026-11-08-apolles-design.md`, lines 25, 123, 156) already asks for
this data structure with a 0% default and a separate "service charge" line. The name on screen is
**"Affiliate service charge"** (Expedia: never the word "fee" for a charge of ours).

## Rules (money)

- A rule is `{ type: PERCENT (basis points) | FIXED (cents per room), value }`. The agency's own rule
  wins over the default. No row means 0.
- Charge = PERCENT: `floor((supplierTotal × bp + 5000) / 10000)` (round half up once, as on quotes);
  FIXED: `value × rooms`. Integer cents only. Limits: 0 to 50%, or USD 0 to 1,000 per room.
- **The supplier's price is never changed.** `Booking.totalMinor`, the rooms' totals and every price
  line stay the supplier's own (all checks that they add up stay as they are). The charge is its own
  column, `Booking.serviceChargeMinor`.
- What the agency pays = supplier total + service charge. The hold, the charge to the balance
  (`chargedMinor`) and the "Book and pay" amount use it. The browser's number is only compared.
- The charge is worked out on the server, always from the agency's rule:
  - search results and hotel pages (the shown price, the price filter);
  - the guest-details step (draft) and again at the price check, with the rule as it is then.
    A changed rule shows as a changed price ("was / now"), like a supplier price change;
  - at "Book" it is the one the price check stored (the agent saw that number).
- Cancellation: agency charge = supplier charge `C` + kept service charge `k`, where `k = 0` when
  `C = 0`, `k = S` when `C` is the whole supplier price, else `floor(S × C / T)` (rounded in the
  agency's favour). Refund = paid − (C + k).
- Quotes: a quoted room's net is what the agency pays (supplier total + service charge), so the
  agency's profit and the "below your net price" warning stay true.
- Reports: the agency's own reports already use what it paid. The admin's monthly reconciliation
  compares the supplier's invoice with (agency paid − Apolles service charge kept), and shows the
  service charge as its own column (Apolles revenue), so a markup is never read as a difference.

## Screens

- Admin: **Settings → Apolles service charge** (default) and a field per agency on the agency's
  page. A warning: "Expedia must approve an addition before you set more than 0%." Every change
  writes an audit row.
- Agent: when the charge is 0 nothing changes. When it is above 0, every price the agent sees is
  what the agency pays, and wherever the price is broken down a separate line says
  "Affiliate service charge (charged by Apolles)". The supplier's own lines stay identical.

## Not in this change

- The admin search that looks like the agent's (next plan, separate PR).
- Any change to the supplier's price, taxes or lines.

## Steps (TDD, each with its tests first)

1. Schema: `PlatformSetting` (one row), `Agency.serviceChargeType/Value` (null = default),
   `Booking.serviceChargeMinor` (default 0) and `previousServiceChargeMinor`. Migration.
2. `src/server/service-charge.ts`: the pure math (charge, SQL price expression, kept share on
   cancellation, kept share read back from a paid amount) and `serviceChargeRuleFor(agencyId)`.
3. Admin: settings page + per-agency field, Zod input, audit rows.
4. Search: shown prices and the price filter include the charge.
5. Booking: draft, price check, book (hold and charge), cancel quote, cancel charge, refund.
6. Screens: price details, review page, booking page, statement, emails, quotes, assistant, MCP.
7. Reconciliation and admin booking pages.
