"use client";

import { useActionState } from "react";
import { DestinationPicker } from "@/app/(agent)/search/destination-picker";
import { alertError, btnPrimary, hint, input, label } from "@/components/ui";
import { adminSearchAction } from "./actions";
import type { AdminSearchFormState, AdminSearchValues } from "./form-state";

// The admin's search form (owner decision 2026-12-14): one room; the point of sale (the country
// an agency would be in) and the guests' nationality are chosen here, since an admin has no
// agency. The destination box is the agents' own, fed by the admin-only suggestions.
export function AdminSearchForm({ defaults, countries }: { defaults: AdminSearchValues; countries: { code: string; name: string }[] }) {
  const [state, action, pending] = useActionState<AdminSearchFormState, FormData>(adminSearchAction, null);
  const v = state?.values ?? defaults;
  return (
    <form action={action} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_auto_1fr]" aria-describedby={state ? "admin-search-error" : undefined}>
      <div className="flex flex-col gap-1.5 text-xs font-semibold sm:col-span-2 lg:col-span-1">
        <span>Destination or hotel</span>
        <DestinationPicker key={`${v.destinationId}|${v.propertyId}`} defaultId={v.destinationId} defaultPropertyId={v.propertyId} defaultLabel={v.destinationLabel} suggestUrl="/admin/search/destinations" />
      </div>
      <label className={label}>
        Check-in
        <input type="date" name="checkin" required defaultValue={v.checkin} className={input} />
      </label>
      <label className={label}>
        Check-out
        <input type="date" name="checkout" required defaultValue={v.checkout} className={input} />
      </label>
      <label className={label}>
        Adults
        <select name="adults" defaultValue={v.adults} className={input}>
          {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <label className={label}>
        Children&apos;s ages
        <input type="text" name="childAges" defaultValue={v.childAges} placeholder="e.g. 4, 9" inputMode="numeric" maxLength={40} className={input} />
      </label>
      <label className={label}>
        Point of sale (agency country)
        <select name="countryCode" defaultValue={v.countryCode} className={input}>
          {countries.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label className={label}>
        Guests&apos; nationality
        <select name="nationality" defaultValue={v.nationality} className={input}>
          {countries.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <div className="flex items-end sm:col-span-2 lg:col-span-3">
        <button type="submit" disabled={pending} className={btnPrimary}>
          {pending ? "Asking the suppliers…" : "Search every supplier"}
        </button>
      </div>
      <p className={`${hint} sm:col-span-2 lg:col-span-5`}>One room. Up to the first 250 hotels of a destination, in the order agents see them. Nothing can be booked from here.</p>
      {state ? (
        <p id="admin-search-error" role="alert" className={`${alertError} sm:col-span-2 lg:col-span-5`}>
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
