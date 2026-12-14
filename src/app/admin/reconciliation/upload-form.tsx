"use client";

import { useActionState } from "react";
import { alertError, alertSuccess, btnPrimary, hint, input, label } from "@/components/ui";
import { uploadStatementAction } from "./actions";
import type { ReconciliationFormState } from "./form-state";

// Upload of the supplier's monthly file. Month and supplier start at the report on screen.
export function UploadForm({ month, supplier, suppliers }: { month: string; supplier: string; suppliers: { value: string; name: string }[] }) {
  const [state, formAction, pending] = useActionState<ReconciliationFormState, FormData>(uploadStatementAction, null);
  return (
    <form action={formAction} className="flex flex-col gap-3">
      {state ? (
        <div role={state.status === "error" ? "alert" : "status"} className={state.status === "error" ? alertError : alertSuccess}>
          <p>{state.message}</p>
          {state.errors?.length ? (
            <ul className="mt-1.5 list-disc pl-5">
              {state.errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      <div className="grid items-end gap-3 sm:grid-cols-[auto_auto_1fr_auto]">
        <label className={label}>
          Month
          <input type="month" name="month" required defaultValue={month} className={input} />
        </label>
        <label className={label}>
          Supplier
          <select name="supplier" defaultValue={supplier} className={input}>
            {suppliers.map((s) => (
              <option key={s.value} value={s.value}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          Supplier&apos;s file (CSV, at most 1 MB)
          <input type="file" name="file" required accept=".csv,text/csv" className={input} />
        </label>
        <button type="submit" disabled={pending} className={btnPrimary}>
          {pending ? "Uploading…" : "Upload file"}
        </button>
      </div>
      <p className={hint}>
        Columns: reference (our APL reference or the supplier&apos;s itinerary number), amount (USD, a credit is negative) and, if you like, currency (USD). Uploading again for the same month and
        supplier replaces the earlier file.
      </p>
    </form>
  );
}
