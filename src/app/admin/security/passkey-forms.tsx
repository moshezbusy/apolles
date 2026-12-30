"use client";

import type { PublicKeyCredentialCreationOptionsJSON } from "@simplewebauthn/browser";
import { startRegistration } from "@simplewebauthn/browser";
import { useRef, useState, useTransition } from "react";
import { alertError, btnDanger, btnPrimary, btnSecondary, codeInput, input, label } from "@/components/ui";
import { finishPasskeyRegistrationAction, removePasskeyAction, startPasskeyRegistrationAction } from "./passkey-actions";

// "Add this device": name, the authenticator code when needed, then the browser's own fingerprint
// or face prompt. If the prompt is closed, trying again uses the same request, so the code is not
// asked for twice, unless less than a minute of it is left: the server would refuse the answer
// after the device has already made its key.
const MIN_LEFT_MS = 60_000;

export function AddPasskeyForm({ needCode }: { needCode: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const [askCode, setAskCode] = useState(needCode); // the server can ask for it later on too
  const [codeDone, setCodeDone] = useState(false);
  const [pending, startTransition] = useTransition();
  const request = useRef<{ options: PublicKeyCredentialCreationOptionsJSON; endsAt: number } | null>(null);

  function newRequest() {
    request.current = null;
    setCodeDone(false);
  }

  function add(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const deviceName = String(form.get("deviceName")).trim();
    if (!deviceName) return setError("Enter a name for this device, up to 40 characters.");
    setError(null);
    startTransition(async () => {
      if (request.current && request.current.endsAt - Date.now() < MIN_LEFT_MS) newRequest();
      if (!request.current) {
        const askedAt = Date.now();
        const started = await startPasskeyRegistrationAction(form.get("code") ?? "");
        if ("error" in started) {
          if (started.needCode) setAskCode(true);
          return setError(started.error);
        }
        request.current = { options: started.options, endsAt: askedAt + (started.options.timeout ?? 0) };
        setCodeDone(true);
      }
      const { options, endsAt } = request.current;
      let answer;
      try {
        answer = await startRegistration({ optionsJSON: { ...options, timeout: endsAt - Date.now() } });
      } catch (caught) {
        const known = caught instanceof Error && caught.name === "InvalidStateError";
        return setError(known ? "This device is already added." : "The device was not added. Try again, and check that fingerprint or face unlock is turned on for it.");
      }
      const result = await finishPasskeyRegistrationAction(answer, deviceName);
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
      <label className={`${label} w-full sm:w-[260px]`}>
        Device name
        <input type="text" name="deviceName" maxLength={40} required autoComplete="off" placeholder="Office laptop" className={input} />
      </label>
      {askCode && !codeDone ? (
        <label className={`${label} w-full sm:w-[220px]`}>
          Code from your authenticator app
          <input type="text" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required className={codeInput} />
        </label>
      ) : null}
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
  const [wentBack, setWentBack] = useState(false); // keyboard focus returns to this button
  const [pending, startTransition] = useTransition();
  if (!asking) {
    return (
      <button type="button" autoFocus={wentBack} onClick={() => setAsking(true)} aria-label={`Remove ${name}`} className={btnSecondary}>
        Remove
      </button>
    );
  }
  return (
    <div className="flex flex-wrap gap-3">
      <button type="button" disabled={pending} onClick={() => startTransition(() => removePasskeyAction(id))} aria-label={pending ? undefined : `Remove device ${name}`} className={btnDanger}>
        {pending ? "Removing…" : "Remove device"}
      </button>
      <button
        type="button"
        autoFocus
        disabled={pending}
        onClick={() => {
          setWentBack(true);
          setAsking(false);
        }}
        className={btnSecondary}
      >
        Go back
      </button>
    </div>
  );
}
