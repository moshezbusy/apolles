# Admin screens on the black and neon green look

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this
> plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

## Owner request (chat, 2026-12-14)

"Match the admin to the black and neon design of 11.12 (tokens, logo, no fixed colours)."
The design decision is `docs/decisions/2026-12-11-black-and-neon-green-look.md`. It changed the
agent screens; the admin header still has the old white bar and the "Apolles Admin" text, and the
admin screens still carry fixed colour values (`#9b3b2e`, `bg-white`, ...).

## What changes

1. **Admin header** looks like the agent header: near-black bar (`night`), the "apolles." wordmark
   with the neon dot (one shared `Wordmark` component for both headers), a small "Admin" label
   next to it, tabs in light grey, the open tab white with a neon line under it, the phone "Menu"
   button in its dark form. Counters stay red (they are warnings).
2. **No fixed colours** in the admin pages, `AdminHeader`, and the shared pieces the admin uses
   (`ui.ts`, `PhoneMenu`, `StatePanel`, `SupplierTag`): every colour that was written as a value
   becomes a named token in `src/app/globals.css` (same value, so agent screens look exactly as
   before). `bg-white` becomes `bg-paper`. Shadows become theme shadows (`shadow-card`, ...).
3. A test reads those files and fails on any hex colour, `rgb(...)`, or a Tailwind palette colour
   (`bg-white`, `text-red-600`, ...), so it stays that way.

## Not in this change

- Layout and content of the admin screens do not change (same as the 11.12 decision for agents).
- Agent pages keep their own fixed values for now (outside this request); they only follow the
  shared pieces, whose look does not change.
- Client documents (voucher, statement PDF) do not change.

## Tasks

### Task 1: tokens

**Files:** `src/app/globals.css`, `src/app/globals-css.test.ts`.

- [ ] Test first: the new tokens exist with the values the code used (`line-strong #dde1ea`,
  `line-soft #eceff5`, `subtle #5a5f6c`, `ink-2 #4a4f5c`, `danger #8a3f32`, `alert #9b3b2e`,
  `warn #6f5a20`, ...), and `--shadow-card`.
- [ ] Add them. Run, commit.

### Task 2: no fixed colours

**Files:** `src/components/ui.ts`, `PhoneMenu.tsx`, `StatePanel.tsx`, `SupplierTag.tsx`,
`AdminHeader.tsx`, every file under `src/app/admin/`; new `src/app/admin-colours.test.ts`.

- [ ] Test first: no hex, `rgb`/`rgba`, or palette colour class in those files.
- [ ] Replace each value with its token. Run the whole suite (the agent page tests cover the
  shared pieces), commit.

### Task 3: admin header

**Files:** new `src/components/Wordmark.tsx`; `src/components/Header.tsx`,
`src/components/AdminHeader.tsx`, `src/app/admin-pages.test.tsx`.

- [ ] Tests first: the admin header is `bg-night`; it has the "apolles" wordmark with the neon
  dot (`aria-label="Apolles admin"`, links to `/admin`) and the "Admin" label; the open tab has
  the neon line (`after:bg-accent`) and white text; the phone menu is the dark one.
- [ ] Implement; the agent header uses the same `Wordmark` (its tests stay green). Commit.
- [ ] Look at the admin screens in the browser at 1440 and 390 wide.
- [ ] `pnpm typecheck && pnpm lint && pnpm test && pnpm build`, code review, PR.

## Not verified by this plan

- Expedia's site review of admin screens (unchanged from before: no Expedia logo anywhere).

## After review (2026-12-14)

- **Fixed:** the guest form's wrong field had lost its red border (it swapped a class string that
  no longer existed). The red field is now `inputInvalid` in `ui.ts`, next to `input`, with a test.
- **Fixed:** the open date field had lost its dark border (named classes sort after arbitrary
  ones in Tailwind 4). In `ui.ts` every colour that used to be a value is now used through its
  CSS variable as an arbitrary value (`border-(--color-line-strong)`), so the order of the CSS,
  and which class wins, is exactly as before. Checked in the built CSS.
- **Fixed:** one wordmark only: the one in `PublicHeader.tsx`, used by the agent, admin and
  public headers.
- **Fixed:** the colour test now also catches more palette names, `border-t-...`,
  `ring-offset-...`, `placeholder-...`, colour words in brackets, `hsl()`/`oklch()`, inline style
  colours and SVG fill values, and reads `PublicHeader` and `DateField` too.
- **Left for the admin search change (next PR):** the agent search pieces the old admin search
  pages render (`result-card.tsx`, `rooms-table.tsx`, `parts.tsx`) still have fixed colours; that
  change replaces those admin pages.
