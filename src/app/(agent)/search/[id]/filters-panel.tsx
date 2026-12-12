"use client";

import { useId, useState, type ReactNode } from "react";
import { FiltersIcon } from "@/components/FiltersIcon";
import { btnSecondary } from "@/components/ui";

// Results filters (screen 08). On a phone the form would fill the first screen before any
// hotel, so below lg it folds away behind a "Filters" button (plan 9). From lg up it is always
// shown, as before. One form either way: nothing is rendered twice.
export function FiltersPanel({ activeCount, children }: { activeCount: number; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)} className={`${btnSecondary} w-full gap-2 lg:hidden`}>
        <FiltersIcon />
        <span>
          Filters{activeCount > 0 ? <span className="font-normal text-muted"> · {activeCount} on</span> : null}
        </span>
      </button>
      <div id={id} className={`${open ? "block" : "hidden"} lg:block`}>
        {children}
      </div>
    </>
  );
}
