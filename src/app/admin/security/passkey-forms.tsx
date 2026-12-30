"use client";

import type { PublicKeyCredentialCreationOptionsJSON } from "@simplewebauthn/browser";
import { startRegistration } from "@simplewebauthn/browser";
import { useRef, useState, useTransition } from "react";
import { alertError, btnDanger, btnPrimary, btnSecondary, codeInput, input, label } from "@/components/ui";
import { finishPasskeyRegistrationAction, removePasskeyAction, startPasskeyRegistrationAction } from "./passkey-actions";

// "Add this device": name, the authenticator code when needed, then the browser's own fingerprint
// or face prompt. If the prompt is closed, trying again uses the same request, so the code is not
// asked for twice.
export function AddPasskeyForm({ needCode }: { needCode: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const [codeDone, setCodeDone] = useState(false);
  const [pending, startTransition] = useTransition();
  const request = useRef<PublicKeyCredentialCreationOptionsJSON | null>(null);

  function newRequest() {
    request.current = null;
    setCodeDone(false);
  }

  function add(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError(null);
    startTransition(async () => {
      if (!request.current) {
        const started = await startPasskeyRegistrationAction(form.get("code") ?? "");
        if ("error" in started) return setError(started.error);
        request.current = started.options;
        setCodeDone(true);
      }
      let answer;
      try {
        answer = await startRegistration({ optionsJSON: request.current });
      } catch (caught) {
        const known = caught instanceof Error && caught.name === "InvalidStateError";
        return setError(known ? "This device is already added." : "The device was not added. Try again, and check that fingerprint or face unlock is turned on for it.");
      }
      const result = await finishPasskeyRegistrationAction(answer, form.get("deviceName"));
      if ("error" in result) {
        if (result.restart) newRequest();
        setError(result.error);
      }
    });
  }

  return (
    <form onSubmit={add} className="flex flex-col gap-3">
      {error ? (
        <p role="alert" className={alertError}>
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-end gap-3">
        <label className={`${label} w-full sm:w-[260px]`}>
          Device name
          <input type="text" name="deviceName" maxLength={40} required autoComplete="off" placeholder="Office laptop" className={input} />
        </label>
        {needCode && !codeDone ? (
          <label className={`${label} w-full sm:w-[220px]`}>
            Code from your authenticator app
            <input type="text" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required className={codeInput} />
          </label>
        ) : null}
      </div>
      <div>
        <button type="submit" disabled={pending} className={btnPrimary}>
          {pending ? "Adding device…" : "Add this device"}
        </button>
      </div>
    </form>
  );
}

// Two steps: the first click asks, the second removes.
export function RemovePasskeyButton({ id, name }: { id: string; name: string }) {
  const [asking, setAsking] = useState(false);
  const [pending, startTransition] = useTransition();
  if (!asking) {
    return (
      <button type="button" onClick={() => setAsking(true)} aria-label={`Remove ${name}`} className={btnSecondary}>
        Remove
      </button>
    );
  }
  return (
    <div className="flex flex-wrap gap-3">
      <button type="button" disabled={pending} onClick={() => startTransition(() => removePasskeyAction(id))} className={btnDanger}>
        {pending ? "Removing…" : "Remove device"}
      </button>
      <button type="button" disabled={pending} onClick={() => setAsking(false)} className={btnSecondary}>
        Go back
      </button>
    </div>
  );
}
