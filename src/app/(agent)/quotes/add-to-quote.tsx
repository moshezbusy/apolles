"use client";

import { ChevronIcon } from "@/components/ChevronIcon";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { startTransition, useActionState, useEffect, useRef } from "react";
import { alertError, alertSuccess, btnSecondary } from "@/components/ui";
import type { ActionState } from "./action-state";
import { withQuote } from "./quote-choice";

type Action = (previous: ActionState, formData: FormData) => Promise<ActionState>;

// The menu looks like the header's menus (Header.tsx): the same white panel, border and shadow.
// It hangs under the button from the right edge of the box the buttons sit in (the <details>
// itself is not positioned, so the panel is placed against that box, which must be `relative`):
// the box is as wide as the card or the actions cell, so the panel never runs off a phone screen.
const panel =
  "absolute right-0 z-20 mt-1.5 flex w-[min(340px,calc(100vw-56px))] flex-col rounded-[11px] border border-[#e2e6ee] bg-white p-[7px] text-left shadow-[0_15px_38px_rgba(12,13,14,0.14)]";
// The small text link form: the look of the page's other text links, at the rate row's size.
const linkSummary = "inline-flex min-h-10 items-center text-[13px] font-semibold text-brand hover:underline";
const item =
  "flex w-full items-center justify-between gap-2 rounded-[7px] px-2.5 py-2 text-left text-[12.5px] text-[#4a4f5c] hover:bg-[#f2f4fa] hover:text-brand disabled:cursor-not-allowed disabled:opacity-60";

// "Add to quote" on the results cards (screen 08) and the rate rows (screen 09): one button that
// opens a menu of the agency's open quotes and "New quote" (owner decision 2026-12-01). A choice
// sends the rate's own form (the search, the rate and the chosen bed type) with that quote, so
// the agent picks the bed once for "Book" and for the quote. (A submit button cannot carry the
// quote itself: React takes over the name of a button whose formAction is a function.) The server
// reads the room and its price from the search; the browser only names them. The menu is a plain
// <details> (data-menu: MenuCloser closes it on a tap outside, on Escape and after a choice).
// It draws the button and, after an add, a message: put it in a `relative` wrapping flex box,
// where the menu hangs from the box's right edge and the message takes a full line under the
// buttons.
export function AddToQuote({
  formId,
  quotes,
  defaultQuoteId,
  action,
  variant = "button",
}: {
  formId: string;
  quotes: { id: string; label: string }[];
  defaultQuoteId: string | null;
  action: Action;
  // "link": a small text link next to the rate's one primary button (hotel page, owner decision 2026-12-08).
  variant?: "button" | "link";
}) {
  const [state, formAction, pending] = useActionState<ActionState, FormData>(action, null);
  // After an add, the quote it went to comes first (also a quote just made by "New quote"), so
  // the next room goes to the same quote with one more click.
  const added = state?.status === "success" ? (state.quoteId ?? null) : null;
  // Every card and rate row of the page then offers that quote first: the page URL gets ?quote=
  // (as when the agent came from the quote's "+ Add hotel"). Once for each add: two rows that
  // added to two different quotes must not keep putting their own quote back in the URL.
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const inUrl = useRef<string | null>(null);
  useEffect(() => {
    if (!added || inUrl.current === added) return;
    inUrl.current = added;
    if (params.get("quote") === added) return;
    const next = new URLSearchParams(params.toString());
    next.set("quote", added);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  }, [added, params, pathname, router]);
  const add = (quoteId: string) => {
    const form = document.getElementById(formId);
    if (!(form instanceof HTMLFormElement)) return;
    const data = withQuote(new FormData(form), quoteId);
    startTransition(() => formAction(data));
  };
  const list = added && !quotes.some((q) => q.id === added) ? [{ id: added, label: "The quote you just started" }, ...quotes] : quotes;
  // The quote the agent is working on: the one just added to, else the one they came from.
  const current = added ?? (defaultQuoteId && quotes.some((q) => q.id === defaultQuoteId) ? defaultQuoteId : null);
  const ordered = current ? [...list.filter((q) => q.id === current), ...list.filter((q) => q.id !== current)] : list;
  return (
    <>
      <details data-menu="nav">
        <summary
          data-add-to-quote={variant}
          className={`${variant === "link" ? linkSummary : `${btnSecondary} w-full`} cursor-pointer list-none gap-1.5 whitespace-nowrap [&::-webkit-details-marker]:hidden`}
        >
          {pending ? "Adding…" : "Add to quote"}
          <ChevronIcon className="h-4 w-4 text-[#5a5f6c]" />
        </summary>
        <div className={panel}>
          {ordered.length > 0 ? (
            <>
              <p className="px-2.5 pb-1 pt-1.5 text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#5a5f6c]">Your open quotes</p>
              <div className="flex max-h-60 flex-col overflow-y-auto">
                {ordered.map((q) => (
                  <button key={q.id} type="button" data-quote-id={q.id} title={q.label} onClick={() => add(q.id)} disabled={pending} className={item}>
                    <span className={`min-w-0 truncate ${q.id === current ? "font-bold text-brand" : ""}`}>{q.label}</span>
                    {q.id === current ? <span className="shrink-0 text-[10.5px] font-bold uppercase tracking-[0.08em] text-brand-2">Current</span> : null}
                  </button>
                ))}
              </div>
              <hr className="my-1 border-line" />
            </>
          ) : null}
          <button type="button" data-quote-id="new" onClick={() => add("new")} disabled={pending} className={`${item} font-semibold text-brand`}>
            + New quote
          </button>
        </div>
      </details>
      {state ? (
        <p role={state.status === "error" ? "alert" : "status"} className={`${state.status === "error" ? alertError : alertSuccess} basis-full`}>
          {state.message}
          {state.status === "success" && state.quoteId ? (
            <>
              {" "}
              <Link href={`/quotes/${state.quoteId}`} className="font-bold underline">
                Open the quote
              </Link>
            </>
          ) : null}
        </p>
      ) : null}
    </>
  );
}
