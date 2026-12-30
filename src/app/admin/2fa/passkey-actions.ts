"use server";

import type { PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/server";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { endCurrentSession, renewSessionCookie, requireAdminPendingTotp } from "@/server/auth/guards";
import { parseAuthentication } from "@/server/auth/passkey-input";
import { finishPasskeySignIn, startPasskeySignIn } from "@/server/auth/passkeys";
import { getClientIp } from "@/server/client-ip";
import { SIGN_IN_RATE_LIMIT_COPY, hitIpRateLimit } from "@/server/rate-limit";
import { TOTP_LOCKED_COPY, rememberAdminBrowser } from "./code-result";

export type PasskeyError = { error: string; locked?: true };

const WRONG_COPY = "This device was not accepted. Try again, or use the 6-digit code.";
const EXPIRED_COPY = "That took too long. Try again.";

async function locked(): Promise<PasskeyError> {
  await endCurrentSession();
  return { error: TOTP_LOCKED_COPY, locked: true };
}

// Sign-in step 2 with a fingerprint or face, part 1: the request the device signs.
export async function startPasskeySignInAction(): Promise<{ options: PublicKeyCredentialRequestOptionsJSON } | PasskeyError> {
  const { sessionId, totpConfirmed } = await requireAdminPendingTotp();
  if (!totpConfirmed) redirect("/admin/2fa/setup");
  const started = await startPasskeySignIn(sessionId);
  if (started.status === "OK") return { options: started.options };
  return started.status === "LOCKED" ? locked() : { error: WRONG_COPY };
}

// Part 2: the device's answer. Same per-IP limit as the 6-digit code. Never logs the answer.
export async function finishPasskeySignInAction(answer: unknown): Promise<PasskeyError> {
  const { userId, sessionId, totpConfirmed } = await requireAdminPendingTotp();
  if (!totpConfirmed) redirect("/admin/2fa/setup");
  const { allowed } = await hitIpRateLimit("totp", getClientIp(await headers()));
  if (!allowed) return { error: SIGN_IN_RATE_LIMIT_COPY };

  const response = parseAuthentication(answer);
  if (!response) return { error: WRONG_COPY };
  switch (await finishPasskeySignIn(sessionId, response)) {
    case "OK":
      // Fully signed in now: the session gets a new token; the one from before stops working.
      await renewSessionCookie(sessionId);
      await rememberAdminBrowser(userId);
      redirect("/admin");
    case "LOCKED":
      return locked();
    case "EXPIRED":
      return { error: EXPIRED_COPY };
    case "WRONG":
      return { error: WRONG_COPY };
    case "UNAVAILABLE":
      redirect("/admin");
  }
}
