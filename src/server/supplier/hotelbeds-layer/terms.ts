import type { ShownTerms } from "@/server/supplier/types";

// Are the final cancellation terms the ones the agent was shown? TBO can move the price by a cent
// between the search and the price check, and works percentage charges out of the total, so the
// amounts move with it. What counts: refundable or not, the moments the charges start, and each
// charge's share of the total (or the very same amount). The shares are compared in whole numbers, allowing only for the
// rounding of the two amounts to a cent. Anything that does not read is "not the same".
export function sameTerms(shown: ShownTerms, final: ShownTerms): boolean {
  if (shown.refundable !== final.refundable || shown.cancelPenalties.length !== final.cancelPenalties.length) return false;
  const [totalA, totalB] = [BigInt(shown.totalMinor), BigInt(final.totalMinor)];
  return shown.cancelPenalties.every((a, i) => {
    const b = final.cancelPenalties[i]!;
    const [startA, startB] = [Date.parse(a.start), Date.parse(b.start)];
    if (!Number.isFinite(startA) || startA !== startB) return false;
    if (!a.amount || !b.amount || a.amount.currency !== b.amount.currency) return false;
    if (a.amount.minor === b.amount.minor) return true; // a fixed charge does not move with the total
    const difference = BigInt(a.amount.minor) * totalB - BigInt(b.amount.minor) * totalA;
    return (difference < BigInt(0) ? -difference : difference) <= totalA + totalB;
  });
}
