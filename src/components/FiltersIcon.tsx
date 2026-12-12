// The "Filters" button's icon (owner's note 2026-12-12: a tiny arrow glued to the word read as
// a mistake): three sliders, drawn like the calendar icon (DateField.tsx).
export function FiltersIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className="h-[18px] w-[18px] shrink-0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
      <path d="M3 5.5h8M15 5.5h2M3 10h2M9 10h8M3 14.5h6M13 14.5h4" />
      <circle cx="13" cy="5.5" r="2" />
      <circle cx="7" cy="10" r="2" />
      <circle cx="11" cy="14.5" r="2" />
    </svg>
  );
}
