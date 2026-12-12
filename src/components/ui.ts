// Shared class strings for the mockup design (Apolles-Mockups.zip). One place, so every page
// draws buttons, inputs, cards, alerts and tables the same way. Colours come from the theme
// tokens in src/app/globals.css.

export const btnPrimary =
  "inline-flex min-h-[42px] items-center justify-center rounded-lg bg-brand px-4 text-sm font-bold text-paper hover:bg-brand-dark disabled:cursor-not-allowed disabled:opacity-60";

// The one neon button of a screen (owner decision 2026-12-11): Search, and Change search on the
// results. Dark text on neon green.
export const btnAccent =
  "inline-flex min-h-[42px] items-center justify-center rounded-lg bg-accent px-5 text-sm font-bold text-night hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-60";

export const btnSecondary =
  "inline-flex min-h-[42px] items-center justify-center rounded-lg border border-[#dde1ea] bg-white px-4 text-sm font-bold text-brand hover:border-[#c9ced9] hover:bg-brand-soft disabled:cursor-not-allowed disabled:opacity-60";

export const btnDanger =
  "inline-flex min-h-[42px] items-center justify-center rounded-lg bg-[#8a3f32] px-4 text-sm font-bold text-paper hover:bg-[#74342a] disabled:cursor-not-allowed disabled:opacity-60";

export const link = "text-sm font-semibold text-brand hover:underline disabled:opacity-60";

export const label = "flex flex-col gap-1.5 text-xs font-semibold text-[#3a3e48]";

// Focus: a solid brand-green border and ring, clearly visible for keyboard users (WCAG 2.4.7).
// Size and weight are not in the base, so the code input can set its own without a conflict.
const inputBase =
  "min-h-10 w-full rounded-lg border border-[#dde1ea] bg-paper px-3 py-2 text-ink placeholder:text-[#9ca1ad] outline-none transition focus:border-brand focus:ring-2 focus:ring-brand/40";
// 16px on a phone: iPhone Safari zooms the page in on any field smaller than that (plan 9).
export const input = `${inputBase} text-base font-normal sm:text-sm`;
// For a field with its own text size (both sizes: 16px or more on a phone). Never add a size to
// `input`: its sm:text-sm would win from 640px up (ui.test.ts checks).
export const inputUnsized = `${inputBase} font-normal`;
// The 6-digit 2FA code field: large, bold, spaced digits.
export const codeInput = `${inputBase} text-center text-xl font-bold tracking-[0.4em]`;

export const hint = "text-xs text-muted";

export const card =
  "rounded-2xl border border-line bg-paper";

const alertBase = "rounded-[9px] border px-3 py-2.5 text-[13px] leading-normal";
export const alertError = `${alertBase} border-[#edd9d4] bg-[#fbf4f2] text-[#8a3f32]`;
export const alertInfo = `${alertBase} border-[#eadfbe] bg-[#fff9e9] text-[#6f5a20]`;
export const alertSuccess = `${alertBase} border-[#cfe6d6] bg-ok-soft text-ok`;

export const pageTitle = "text-[34px] font-bold leading-tight tracking-[-0.5px] text-ink";
export const sectionTitle = "text-base font-bold text-ink";
export const eyebrow = "text-xs font-extrabold uppercase tracking-[0.16em] text-brand-2";

// Tables (mockup 13, Bookings): white rounded card, small uppercase headers, dark cell text.
// Below md (plan 9) a table turns into cards: each row a two-column grid, each cell a block with
// its column name above the value (the cell's data-label, drawn with ::before); the first cell
// is the card's title and spans the row. Every <td> needs data-label (ui.test.ts checks).
export const tableWrap =
  "overflow-x-auto rounded-[18px] border border-line bg-white shadow-[0_14px_36px_rgba(12,13,14,0.08)]";
export const table = "w-full text-left text-sm max-md:block";
export const thead = "border-b border-line max-md:hidden";
export const th = "px-4 py-3 text-[11px] font-bold uppercase tracking-[0.08em] text-[#5a5f6c]";
// A body row.
export const tr = "max-md:grid max-md:grid-cols-2 max-md:gap-x-4 max-md:gap-y-3 max-md:px-4 max-md:py-4";
// `cell` has no colour: use it when a cell sets its own (two colour classes on one element
// conflict, and the winner depends on CSS order, not class order). `td` is the dark default.
const cellPhone =
  "max-md:block max-md:min-w-0 max-md:break-words max-md:p-0 max-md:text-left max-md:first:col-span-2 max-md:before:mb-0.5 max-md:before:block max-md:before:text-[10.5px] max-md:before:font-bold max-md:before:uppercase max-md:before:tracking-[0.08em] max-md:before:text-[#5a5f6c] max-md:before:content-[attr(data-label)]";
export const cell = `px-4 py-3.5 align-middle ${cellPhone}`;
// A cell with tall content, aligned to the top of its row (the rooms table on the hotel page).
export const cellTop = `px-4 py-4 align-top ${cellPhone}`;
// A cell whose content needs the card's full width on a phone (actions, long text).
export const cellWide = "max-md:col-span-2";
export const td = `${cell} text-ink`;
export const tbody = "divide-y divide-[#eceff5] max-md:block";

// Status pills (mockup 13): a dot and a soft background.
const pillBase = "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold";
export const pillGreen = `${pillBase} bg-ok-soft text-ok`;
export const pillRed = `${pillBase} bg-[#fbecea] text-[#9b3b2e]`;
// Charges that are neither free nor the whole price (UX review 2026-12-12).
export const pillAmber = `${pillBase} bg-[#fff4d6] text-[#8a5a00]`;
export const pillDot = "h-1.5 w-1.5 rounded-full bg-current";

export const emptyState = `${card} p-6 text-sm text-muted`;
