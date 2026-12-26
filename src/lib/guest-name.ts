// A guest's given or family name as on a travel document: Latin letters (accents allowed),
// spaces, apostrophes, dots and hyphens, starting with a letter. Hebrew, Arabic or Cyrillic
// names are refused with a message to write them in Latin letters. Pure: the guest form checks
// it in the browser's message, the booking service on the server (service.ts).
export const GUEST_NAME_PATTERN = /^[\p{Script=Latin}][\p{Script=Latin}\p{M} '.-]*$/u;

export const GUEST_NAME_LATIN = "Use Latin letters (A to Z), as on the passport.";

// A stricter rule some rates come with: 2 to 25 plain Latin letters and spaces, counted once
// accents, apostrophes and dots are dropped and hyphens become spaces (the supplier layer writes
// the name that way when it books). The name itself is kept as typed.
export function fitsShortName(raw: string): boolean {
  const plain = raw
    .normalize("NFKD")
    .replace(/[\u0300-\u036f'’`.]/g, "")
    .replace(/[-\s]+/g, " ")
    .trim();
  return /^[A-Za-z ]{2,25}$/.test(plain);
}
