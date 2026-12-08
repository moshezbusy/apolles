"use client";

import { useEffect, useState } from "react";

// What the agent reads while a search runs (owner decision 2026-12-08): a few staged messages
// instead of an empty screen. Nothing on the page moves: on the search page the message sits over
// the page under the form (`overlay`, absolute); on the results page it takes the line the loading
// screen already has.
export const PROGRESS_MESSAGES = ["Searching for prices…", "Checking availability…", "Comparing rooms and rates…", "Almost there…"] as const;
const STEP_MS = 2_500;

export function progressMessage(elapsedMs: number): string {
  const step = Math.max(0, Math.floor(elapsedMs / STEP_MS));
  return PROGRESS_MESSAGES[Math.min(step, PROGRESS_MESSAGES.length - 1)]!;
}

// `active`: the overlay form stays on the page (an empty live region) and fills in while the
// search runs, so screen readers announce the first message too.
export function SearchProgress({ overlay = false, active = true }: { overlay?: boolean; active?: boolean }) {
  return (
    <div role="status" className={overlay ? "absolute inset-x-0 top-full z-10 mt-3" : ""}>
      {active ? <Messages overlay={overlay} /> : null}
    </div>
  );
}

function Messages({ overlay }: { overlay: boolean }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(() => {
      const now = Date.now() - started;
      setElapsed(now);
      if (now >= STEP_MS * (PROGRESS_MESSAGES.length - 1)) clearInterval(timer);
    }, STEP_MS);
    return () => clearInterval(timer);
  }, []);
  return (
    <p
      className={`flex items-center gap-2.5 text-sm font-semibold text-brand ${overlay ? "rounded-[12px] border border-[#d3e3da] bg-brand-soft px-4 py-3 shadow-[0_10px_28px_rgba(19,47,39,0.10)]" : ""}`}
    >
      <span aria-hidden="true" className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none" />
      {progressMessage(elapsed)}
    </p>
  );
}
