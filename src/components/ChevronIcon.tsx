// One down-arrow for every field and menu that opens (owner's note 2026-12-12: the tiny "▾"
// characters looked different in each place and too small). Drawn like the calendar icon
// (DateField.tsx). `className` sets the size and colour where the default does not fit.
export function ChevronIcon({ className = "h-4 w-4 text-brand" }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" className={`shrink-0 ${className}`} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5.5 8l4.5 4.5L14.5 8" />
    </svg>
  );
}
