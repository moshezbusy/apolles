# Monthly reconciliation report (admin)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this
> plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

## Owner request and decision (chat, 2026-12-14)

- Spec section 7a: "**Monthly reconciliation:** a report for the admin that compares our CHARGE
  and REFUND with Expedia's actual charges."
- Spec section 0, point 6: when the supplier's cancellation charge differs from the one shown to
  the agent, Apolles absorbs it; "the difference is recorded as an Apolles expense in the
  reconciliation report".
- **Where the supplier's real charges come from** (asked in chat, 2026-12-14): there is no API for
  it; it is on the supplier's monthly invoice. Moshe chose: **the admin uploads a CSV each month**
  (booking reference and amount, copied from the invoice). It is saved, and the report compares.

## How it works, in plain words

1. Once a month the admin opens **Reconciliation**, picks the month and the supplier (Expedia or
   Hotelbeds), and uploads a CSV with these columns:

   ```
   reference,amount,currency
   APL-7K2M9QXA,412.80,USD
   8123456789012,-35.00,USD
   ```

   - `reference`: our booking reference (APL-...) or the supplier's itinerary number.
   - `amount`: what the supplier charged for that booking, in USD; a credit is negative. Commas
     between thousands are fine inside quotes ("1,234.50").
   - `currency`: optional; when there, it must be USD (phase 1 is USD only).
   A file with any wrong line is refused as a whole, with the line numbers. Uploading again for
   the same month and supplier replaces the earlier file. Every upload is written to the action
   log.
2. The report shows every booking of that supplier that had a charge or a refund in our wallet
   ledger that month, or a line on that month's file. For each booking:
   - **Agency paid (net)**: our CHARGE minus our REFUND for it, up to the end of the month.
   - **Supplier billed**: the sum of its lines on every file up to and including that month.
   - **Difference** = supplier billed minus agency paid. Above zero: Apolles paid more than it
     collected, an **Apolles expense** (spec 0.6). Below zero: the supplier billed less.
   - **Result**: Matches · Apolles expense · Supplier billed less · Not on supplier file.
   "Up to the end of the month" on both sides means a charge that the supplier bills a month
   later shows as a difference in the first month and matches in the next.
3. Lines on the file that match no booking of that supplier are listed apart ("Not found in
   Apolles"), so nothing on the invoice is silently ignored.
4. Totals: agency paid, supplier billed, difference, and the Apolles expense (the sum of the
   positive differences). A CSV export has every row.

## Not in this change

- No reading of the supplier's own invoice format: the admin copies two columns into the
  template. (We have no sample of Expedia's or Hotelbeds' invoice file.)
- No money moves: the report only shows. Corrections stay `ADJUSTMENT`s by the admin (spec 7a).
- Markup is 0% (spec section 0, point 3), so agency paid and supplier billed should be equal; if
  markup is ever turned on, the difference column will include it.

## Data

- New tables `SupplierStatement` (month `YYYY-MM`, supplier, file name, uploaded by, when;
  unique per month and supplier) and `SupplierStatementLine` (line number, reference as written,
  amount in cents, currency, the matched booking id or null). Indexes for every query.
- New indexes on `LedgerEntry`: `(type, createdAt)` (the month's charges and refunds) and
  `(bookingRef)` (a booking's charges and refunds to date). The ledger stays append-only.

## Tasks

### Task 1: parse the file (`src/server/admin/reconciliation.ts`)

- [x] Tests first: a good file gives cents (no floats; `"1,234.50"` → 123450, `-35` → -3500,
  `0` → 0); a byte order mark and Windows line ends are fine; columns in any order; missing
  `reference` or `amount` column, an unknown column, a non-USD currency, a bad amount, an empty
  reference, more than 5,000 lines: refused with line numbers (at most 20 messages).
- [x] Implement, run, commit.

### Task 2: save and report

- [x] Tests first: saving matches lines to bookings of that supplier by reference or itinerary
  number; a second upload for the same month replaces the first; the action log has a row.
  The report: matching booking, an expense (supplier charged a higher cancellation charge), a
  booking not on the file, a line not found, a booking of the other supplier left out, a charge
  billed a month later (difference in month 1, matches in month 2), totals; the CSV has every
  row, and text cells are protected against spreadsheet formulas.
- [x] Migration, implement, run, commit.

### Task 3: admin page

- [x] Tests first: `/admin/reconciliation` calls `requireAdmin`; shows the upload form, the
  report, totals and "Download CSV"; the export route calls `requireAdmin`; the upload action
  calls `requireAdmin` and refuses a file over 1 MB; a "Reconciliation" tab in the admin header.
- [x] Implement, look at it at 1440 and 390 wide, commit.
- [x] `pnpm typecheck && pnpm lint && pnpm test && pnpm build`, code review,
  `differential-review` and security review (money and file upload), PR.

## Not verified by this plan

- A real Expedia or Hotelbeds invoice: none exists yet (no live bookings). The first real month
  will show whether their invoice gives one line per booking.

## After review

An independent review found no security problem (admin check on the page, the upload and the
export; strict input checks; integer cents; formula-safe CSV; bounded, indexed queries). It found
one money problem, now fixed:

- **An expense was counted again in later months.** The report compared everything to the end of
  the month, so a booking that moved again later showed the same old expense again. Now each row
  shows the month's own money (paid this month, billed this month), the difference to date, and
  how much the difference changed this month. The month's "Apolles expense" is the sum of the
  rises: one expense is counted once, in the month it arose. "Supplier billed this month" now
  adds up to the month's file (less the lines not found).

Smaller fixes: a line whose booking gets its itinerary number after the upload is matched when
the report is read; Excel's empty trailing columns and rows of commas are accepted; our own
references match in any case (apl-… = APL-…); header problems are capped at 20 like the rest;
a long file name is cut; two uploads at the same moment give a clear message; the first 5,000
bookings are cut in reference order.

Left as is: replacing a file deletes the earlier file's lines (the action log keeps its name and
line count).
