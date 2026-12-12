import Link from "next/link";
import type { ReactNode } from "react";

// The "apolles." wordmark with its neon dot (owner decision 2026-12-11), on the dark bar.
export function Wordmark({ className = "text-[22px]" }: { className?: string }) {
  return (
    <span className={`${className} font-bold tracking-[-0.5px] text-white`}>
      apolles<span aria-hidden="true" className="text-accent">.</span>
    </span>
  );
}

// The signed-out pages' header (UX review 2026-12-12, item 6): the same dark bar and wordmark
// as the agent pages, so the look does not change at sign-in. `children`: the links on the right.
export function PublicHeader({ children }: { children?: ReactNode }) {
  return (
    <header className="sticky top-0 z-20 h-16 bg-night">
      <div className="mx-auto flex h-full w-[min(1200px,calc(100%-40px))] items-center gap-6">
        <Link href="/" aria-label="Apolles">
          <Wordmark />
        </Link>
        {children}
      </div>
    </header>
  );
}

// A plain link on the dark bar.
export const publicHeaderLink = "text-[13px] font-semibold text-night-muted hover:text-white";

// The one name of the join button everywhere (UX review 2026-12-12, item 6).
export const JOIN_LABEL = "Join Apolles";
