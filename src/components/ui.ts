// Shared class strings for the mockup design (Apolles-Mockups.zip). One place, so every page
// draws buttons, inputs, cards, alerts and tables the same way. Colours come from the theme
// tokens in src/app/globals.css, never written as values (owner request 2026-12-14). A colour
// that used to be written as a value is now used through its CSS variable, still as an arbitrary
// value like before, so its place in the generated CSS (and which class wins when a screen adds its own
// border, as the open date field does) stays the same.

export const btnPrimary =
  "inline-flex min-h-[42px] items-center justify-center rounded-lg bg-brand px-4 text-sm font-bold text-paper hover:bg-brand-dark disabled:cursor-not-allowed disabled:opacity-60";

// The one neon button of a screen (owner decision 2026-12-11): Search, and Change search on the
// results. Dark text on neon green.
export const btnAccent =
  "inline-flex min-h-[42px] items-center justify-center rounded-lg bg-accent px-5 text-sm font-bold text-night hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-60";

export const btnSecondary =
  "inline-flex min-h-[42px] items-center justify-center rounded-lg border border-(--color-line-strong) bg-paper px-4 text-sm font-bold text-brand hover:border-(--color-line-hover) hover:bg-brand-soft disabled:cursor-not-allowed disabled:opacity-60";

export const btnDanger =
  "inline-flex min-h-[42px] items-center justify-center rounded-lg bg-(--color-danger) px-4 text-sm font-bold text-paper hover:bg-(--color-danger-dark) disabled:cursor-not-allowed disabled:opacity-60";

export const link = "text-sm font-semibold text-brand hover:underline disabled:opacity-60";

export const label = "flex flex-col gap-1.5 text-xs font-semibold text-(--color-brand-2)";

// Focus: a solid brand-green border and ring, clearly visible for keyboard users (WCAG 2.4.7).
// Size and weight are not in the base, so the code input can set its own without a conflict.
const inputBase =
  "min-h-10 w-full rounded-lg border border-(--color-line-strong) bg-paper px-3 py-2 text-ink placeholder:text-(--color-placeholder) outline-none transition focus:border-brand focus:ring-2 focus:ring-brand/40";
// 16px on a phone: iPhone Safari zooms the page in on any field smaller than that (plan 9).
export const input = `${inputBase} text-base font-normal sm:text-sm`;
// A field marked wrong (mockup 10): `input` with its border colour swapped for a red border and
// ring, so the two border colours never compete in one class list.
export const inputInvalid = input.replace("border-(--color-line-strong)", "border-(--color-danger-ring) ring-2 ring-(--color-danger-ring)/15");
// For a field with its own text size (both sizes: 16px or more on a phone). Never add a size to
// `input`: its sm:text-sm would win from 640px up (ui.test.ts checks).
export const inputUnsized = `${inputBase} font-normal`;
// The 6-digit 2FA code field: large, bold, spaced digits.
export const codeInput = `${inputBase} text-center text-xl font-bold tracking-[0.4em]`;

export const hint = "text-xs text-muted";

export const card =
  "rounded-2xl border border-line bg-paper";

const alertBase = "rounded-[9px] border px-3 py-2.5 text-[13px] leading-normal";
export const alertError = `${alertBase} border-(--color-danger-line) bg-(--color-danger-soft) text-(--color-danger)`;
export const alertInfo = `${alertBase} border-(--color-warn-line) bg-(--color-warn-soft) text-(--color-warn)`;
export const alertSuccess = `${alertBase} border-(--color-ok-line) bg-ok-soft text-ok`;

export const pageTitle = "text-[34px] font-bold leading-tight tracking-[-0.5px] text-ink";
export const sectionTitle = "text-base font-bold text-ink";
export const eyebrow = "text-xs font-extrabold uppercase tracking-[0.16em] text-brand-2";

// Tables (mockup 13, Bookings): white rounded card, small uppercase headers, dark cell text.
// Below md (plan 9) a table turns into cards: each row a two-column grid, each cell a block with
// its column name above the value (the cell's data-label, drawn with ::before); the first cell
// is the card's title and spans the row. Every <td> needs data-label (ui.test.ts checks).
export const tableWrap =
  "overflow-x-auto rounded-[18px] border border-line bg-paper shadow-(--shadow-card)";
export const table = "w-full text-left text-sm max-md:block";
export const thead = "border-b border-line max-md:hidden";
export const th = "px-4 py-3 text-[11px] font-bold uppercase tracking-[0.08em] text-(--color-subtle)";
// A body row.
export const tr = "max-md:grid max-md:grid-cols-2 max-md:gap-x-4 max-md:gap-y-3 max-md:px-4 max-md:py-4";
// `cell` has no colour: use it when a cell sets its own (two colour classes on one element
// conflict, and the winner depends on CSS order, not class order). `td` is the dark default.
const cellPhone =
  "max-md:block max-md:min-w-0 max-md:break-words max-md:p-0 max-md:text-left max-md:first:col-span-2 max-md:before:mb-0.5 max-md:before:block max-md:before:text-[10.5px] max-md:before:font-bold max-md:before:uppercase max-md:before:tracking-[0.08em] max-md:before:text-(--color-subtle) max-md:before:content-[attr(data-label)]";
export const cell = `px-4 py-3.5 align-middle ${cellPhone}`;
// A cell with tall content, aligned to the top of its row (the rooms table on the hotel page).
export const cellTop = `px-4 py-4 align-top ${cellPhone}`;
// A cell whose content needs the card's full width on a phone (actions, long text).
export const cellWide = "max-md:col-span-2";
export const td = `${cell} text-ink`;
export const tbody = "divide-y divide-(--color-line-soft) max-md:block";

// Status pills (mockup 13): a dot and a soft background.
const pillBase = "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold";
export const pillGreen = `${pillBase} bg-ok-soft text-ok`;
export const pillRed = `${pillBase} bg-(--color-alert-soft) text-(--color-alert)`;
// Charges that are neither free nor the whole price (UX review 2026-12-12).
export const pillAmber = `${pillBase} bg-(--color-amber-soft) text-(--color-amber)`;
export const pillDot = "h-1.5 w-1.5 rounded-full bg-current";

export const emptyState = `${card} p-6 text-sm text-muted`;
