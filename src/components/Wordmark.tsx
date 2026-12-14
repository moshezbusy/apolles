import Link from "next/link";

// The "apolles." wordmark with its neon dot (owner decision 2026-12-11), on the near-black bar of
// the agent header and of the admin header. Screen readers hear the label, not the dot.
export function Wordmark({ href, label }: { href: string; label: string }) {
  return (
    <Link href={href} aria-label={label} className="text-[22px] font-bold tracking-[-0.5px] text-paper">
      apolles<span aria-hidden="true" className="text-accent">.</span>
    </Link>
  );
}
