"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useSyncExternalStore, type FormEvent, type ReactNode } from "react";

// The address for what a filters form holds now, as the browser would send the form.
export function filtersHref(action: string, entries: [string, string][]): string {
  const query = new URLSearchParams(entries).toString();
  return query ? `${action}?${query}` : action;
}

// Filters that apply as soon as they change (UX review 2026-12-12, items 2 and 3: the search
// results and the bookings list): a box, a tick, a date or the sort at once, typed words and
// prices once the agent stops typing. The page moves
// to the new address in place, so the box being typed in keeps its focus. Without JavaScript
// it is a plain form sent by "Apply filters" (ApplyWithoutScript), as before.
const TYPING_PAUSE_MS = 600;
const TYPED = new Set(["text", "search", "number"]);

export function AutoFiltersForm({ action, className, children }: { action: string; className: string; children: ReactNode }) {
  const router = useRouter();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  function apply(form: HTMLFormElement) {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const entries: [string, string][] = [];
    for (const [key, value] of new FormData(form)) if (typeof value === "string") entries.push([key, value]);
    router.replace(filtersHref(action, entries), { scroll: false });
  }

  function onChange(event: FormEvent<HTMLFormElement>) {
    const form = event.currentTarget;
    const field = event.target as HTMLInputElement;
    if (TYPED.has(field.type)) {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => apply(form), TYPING_PAUSE_MS);
      return;
    }
    apply(form);
  }

  return (
    <form
      method="get"
      action={action}
      className={className}
      onChange={onChange}
      onSubmit={(event) => {
        event.preventDefault();
        apply(event.currentTarget);
      }}
    >
      {children}
    </form>
  );
}

// The form's button for a browser without JavaScript; gone once the page's script runs.
export function ApplyWithoutScript({ className, children }: { className: string; children: ReactNode }) {
  // false in the server's page, true once the page's script runs (nothing to subscribe to).
  const scripted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  if (scripted) return null;
  return (
    <button type="submit" className={className}>
      {children}
    </button>
  );
}
