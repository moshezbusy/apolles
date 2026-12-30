"use client";

import { startAuthentication } from "@simplewebauthn/browser";
import { useState, useTransition } from "react";
import { alertError, btnPrimary } from "@/components/ui";
import { finishPasskeySignInAction, startPasskeySignInAction, type PasskeyError } from "./passkey-actions";

// "Use fingerprint or face": the browser shows its own prompt. If it is closed or fails, the
// 6-digit code below still works.
export function PasskeySignIn() {
  const [state, setState] = useState<PasskeyError | null>(null);
  const [pending, startTransition] = useTransition();

  function signIn() {
    setState(null);
    startTransition(async () => {
      const started = await startPasskeySignInAction();
      if ("error" in started) return setState(started);
      let answer;
      try {
        answer = await startAuthentication({ optionsJSON: started.options });
      } catch {
        return setState({ error: "Fingerprint or face was not used. Try again, or use the 6-digit code." });
      }
      setState(await finishPasskeySignInAction(answer));
    });
  }

  return (
    <div className="flex flex-col gap-3.5">
      {state ? (
        <p role="alert" className={alertError}>
          {state.error}
        </p>
      ) : null}
      {state?.locked ? null : (
        <button type="button" onClick={signIn} disabled={pending} className={`w-full ${btnPrimary}`}>
          {pending ? "Checking…" : "Use fingerprint or face"}
        </button>
      )}
    </div>
  );
}
