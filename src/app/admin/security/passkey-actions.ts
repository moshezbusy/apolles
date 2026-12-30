"use server";

import type { PublicKeyCredentialCreationOptionsJSON } from "@simplewebauthn/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdminSession } from "@/server/auth/guards";
import { parsePasskeyName, parseRegistration, passkeyId } from "@/server/auth/passkey-input";
import { MAX_PASSKEYS, atPasskeyLimit, finishPasskeyRegistration, removePasskey, startPasskeyRegistration } from "@/server/auth/passkeys";
import { checkTotpCode } from "@/server/auth/totp";
import { TOTP_LOCKED_COPY } from "../2fa/code-result";
import { freshlySignedIn } from "./fresh";

type Failed = { error: string; needCode?: true };
const FULL_COPY = `You can add up to ${MAX_PASSKEYS} devices. Remove one first.`;
const codeField = z.string().max(20);

// "Add this device", part 1. Asks for the authenticator code unless this session entered one a
// moment ago: someone at an unlocked admin browser must not add their own fingerprint.
export async function startPasskeyRegistrationAction(code: unknown): Promise<{ options: PublicKeyCredentialCreationOptionsJSON } | Failed> {
  const { userId, sessionId } = await requireAdminSession();
  if (await atPasskeyLimit(userId)) return { error: FULL_COPY };
  if (!(await freshlySignedIn())) {
    const parsed = codeField.safeParse(code);
    const checked = await checkTotpCode(userId, parsed.success ? parsed.data.replace(/\s/g, "") : "");
    if (checked === "LOCKED") return { error: TOTP_LOCKED_COPY };
    if (checked !== "OK") return { error: "Enter a new 6-digit code from your authenticator app to add a device.", needCode: true };
  }
  const options = await startPasskeyRegistration(sessionId);
  return options ? { options } : { error: "Set up your authenticator app first, then add a device." };
}

// Part 2: the device's answer. `restart`: that request is used up, a new one is needed.
export async function finishPasskeyRegistrationAction(answer: unknown, deviceName: unknown): Promise<{ ok: true } | (Failed & { restart?: true })> {
  const { sessionId } = await requireAdminSession();
  const name = parsePasskeyName(deviceName);
  if (name === null) return { error: "Enter a name for this device, up to 40 characters." };
  const response = parseRegistration(answer);
  if (!response) return { error: "This device was not accepted. Try again.", restart: true };
  switch (await finishPasskeyRegistration(sessionId, response, name)) {
    case "OK":
      revalidatePath("/admin/security");
      return { ok: true };
    case "ALREADY_ADDED":
      return { error: "This device is already added.", restart: true };
    case "TOO_MANY":
      return { error: FULL_COPY, restart: true };
    case "EXPIRED":
      return { error: "That took too long. Try again.", restart: true };
    case "WRONG":
    case "UNAVAILABLE":
      return { error: "This device was not accepted. Try again.", restart: true };
  }
}

// Removing needs no code: it only takes a way in away. The 6-digit code keeps working. Other
// browsers signed in with a fingerprint or face are signed out.
export async function removePasskeyAction(id: unknown): Promise<void> {
  const { userId, sessionId } = await requireAdminSession();
  const parsed = passkeyId.safeParse(id);
  if (parsed.success) await removePasskey(userId, parsed.data, sessionId);
  revalidatePath("/admin/security");
}
