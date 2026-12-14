# Supplier log: delete rows older than 90 days, safely in batches

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this
> plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

## Owner request (chat, 2026-12-14)

"Delete the supplier log after 90 days, per section 6." Spec section 6: "the log is kept 90 days".

## What already exists (found before planning)

- `cleanupSupplierLog()` in `src/server/admin/bookings.ts` deletes `SupplierCallLog` rows older
  than 90 days. The worker runs it every day at 02:00 UTC (job `supplier-log.cleanup`,
  `src/server/jobs/schedule.ts`). Both suppliers (Expedia and Hotelbeds) write to this one table,
  so both are covered. A test already checks a 91-day-old row is deleted.

## What is missing

1. **One big delete.** It removes every old row in one statement. Every other cleanup
   (`src/server/jobs/cleanup.ts`) deletes in batches of 1,000, at most 50 batches a run, so a
   backlog (say the worker was down for a week) never becomes one long, heavy transaction on a
   table full of large JSON bodies. The supplier log should follow the same rule.
2. **The edge is not tested.** A row exactly 90 days old must stay; one a millisecond older goes.
3. **An old comment** in `prisma/schema.prisma` still says "the cleanup job comes with the
   background worker". It came; the comment should say where it is.

## Not in this change

No database change, no new job, no change to how long anything is kept.

## Tasks

### Task 1: batched delete and the edge

**Files:** `src/server/jobs/cleanup.ts` (export `deleteInBatches`), `src/server/admin/bookings.ts`,
`src/server/admin/bookings.test.ts`, `prisma/schema.prisma` (comment only).

- [ ] Test first: with `batchSize: 2`, five rows older than 90 days are all deleted in one run;
  a row exactly 90 days old and a newer row stay; the count returned is 5.
- [ ] Implement with `deleteInBatches` (find ids, delete by ids plus the date condition).
- [ ] `pnpm typecheck && pnpm lint && pnpm test && pnpm build`, review, PR.

## Not verified by this plan

- How long the first run takes on staging's real log size (there is no copy of it here).

## After review (2026-12-14)

- The supplier log can grow by many rows a day (every search call is logged), so its run may take
  up to 500 batches (500,000 rows) instead of 50, and says in the worker's log how many rows went
  and when old rows are still left; the next run goes on.
- `deleteInBatches` moved to its own small file (`src/server/jobs/batches.ts`), so the admin
  service does not import the whole jobs module.
