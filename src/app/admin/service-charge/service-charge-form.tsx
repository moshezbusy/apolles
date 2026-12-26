"use client";

import { useActionState, useState } from "react";
import { alertError, alertInfo, alertSuccess, btnPrimary, hint, input, label } from "@/components/ui";
import type { ServiceChargeFormState } from "./form-state";

type Action = (previous: ServiceChargeFormState, formData: FormData) => Promise<ServiceChargeFormState>;

// One rule: a percent of the supplier's price, or USD per room. `agencyId`: an agency's own rule,
// which can also go back to the default ("Same as the default"). A value above 0 shows
// `warning` (from the server page: the main supplier must approve an addition first, BP5).
export function ServiceChargeForm({
  action,
  agencyId,
  type,
  value,
  canClear = false,
  warning,
}: {
  action: Action;
  agencyId?: string;
  type: "PERCENT" | "FIXED" | "";
  value: string;
  canClear?: boolean;
  warning: string;
}) {
  const [state, formAction, pending] = useActionState(action, null);
  const [chosen, setChosen] = useState(type);
  const [typed, setTyped] = useState(value);
  const above0 = chosen !== "" && Number(typed.replace(",", ".")) > 0;
  return (
    <form action={formAction} className="flex flex-col gap-3">
      {agencyId ? <input type="hidden" name="agencyId" value={agencyId} /> : null}
      <div className="flex flex-wrap items-end gap-3">
        <label className={label}>
          Charge
          <select name="type" value={chosen} onChange={(e) => setChosen(e.target.value as typeof chosen)} className={input}>
            {canClear ? <option value="">Same as the default</option> : null}
            <option value="PERCENT">Percent of the supplier price</option>
            <option value="FIXED">USD per room</option>
          </select>
        </label>
        {chosen !== "" ? (
          <label className={label}>
            {chosen === "PERCENT" ? "Percent (0 to 50)" : "USD per room (0 to 1,000)"}
            <input name="value" value={typed} onChange={(e) => setTyped(e.target.value)} inputMode="decimal" maxLength={10} className={`${input} w-36`} />
          </label>
        ) : (
          <input type="hidden" name="value" value="" />
        )}
        <button type="submit" disabled={pending} className={btnPrimary}>
          {pending ? "Saving…" : "Save"}
        </button>
      </div>
      {above0 ? (
        <p className={alertInfo}>{warning}</p>
      ) : (
        <p className={hint}>0 means agencies pay exactly the supplier&apos;s price.</p>
      )}
      {state ? (
        <p role={state.status === "error" ? "alert" : "status"} className={state.status === "error" ? alertError : alertSuccess}>
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
