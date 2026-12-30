import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { z } from "zod";
import { audit } from "@/server/audit";
import { db } from "@/server/db";
import { isLocked, notLockedAt } from "@/server/auth/lockout";
import { notifyPasskeyAdded } from "@/server/auth/notifications";

// Admin sign-in step 2 with a passkey (owner decision 2026-12-30): fingerprint, face or the
// device's PIN instead of the 6-digit code. The password still comes first, and the code and the
// recovery codes keep working.
// The device signs a random request made for ONE session; it is used once and ends after
// PASSKEY_REQUEST_MS. "User verification" is always required: a device that only noticed a touch
// is refused. Only the public key is stored. Answers and keys are never logged.
// A wrong answer does not count toward the code lockout (a signature cannot be guessed, and a
// failed fingerprint must not lock the admin out); the per-IP limit of the action applies. While
// the second step is locked after wrong codes, a passkey is refused too, and a passkey never
// clears the count of wrong codes: a stolen device plus the password must not restart the tries.

export const MAX_PASSKEYS = 10;
export const PASSKEY_REQUEST_MS = 5 * 60_000;
export const PASSKEY_NAME_MAX = 40;
const ALGORITHMS = [-7, -8, -257]; // ES256, EdDSA, RS256: every current phone and computer

type Purpose = "sign-in" | "register";

// The site a passkey belongs to: this app's own address, never taken from the request.
function site(): { rpID: string; origin: string } {
  const parsed = z.url({ protocol: /^https?$/ }).safeParse(process.env.APP_URL);
  if (!parsed.success) throw new Error("APP_URL is not set to a valid http(s) URL");
  const url = new URL(parsed.data);
  return { rpID: url.hostname, origin: url.origin };
}

async function findAdminSession(sessionId: string) {
  const row = await db.session.findUnique({
    where: { id: sessionId },
    select: {
      expiresAt: true,
      user: {
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          status: true,
          totpConfirmedAt: true,
          lockedUntil: true,
          passkeys: { select: { credentialId: true, transports: true }, orderBy: { createdAt: "asc" } },
        },
      },
    },
  });
  if (!row || row.expiresAt.getTime() <= Date.now()) return null;
  const user = row.user;
  if (user.role !== "ADMIN" || user.status !== "ACTIVE" || !user.totpConfirmedAt) return null;
  return user;
}

const descriptor = (p: { credentialId: string; transports: string[] }) => ({ id: p.credentialId, transports: p.transports as AuthenticatorTransport[] });

// One open request per session: a new one replaces the one before it.
async function saveRequest(sessionId: string, purpose: Purpose, challenge: string): Promise<void> {
  await db.session.updateMany({
    where: { id: sessionId },
    data: { passkeyChallenge: challenge, passkeyPurpose: purpose, passkeyExpiresAt: new Date(Date.now() + PASSKEY_REQUEST_MS) },
  });
}

// Uses up the session's request BEFORE the answer is checked: of two parallel answers only one
// gets it, and a wrong answer needs a new request. Null: none, for something else, or too late.
async function takeRequest(sessionId: string, purpose: Purpose): Promise<string | null> {
  const row = await db.session.findUnique({ where: { id: sessionId }, select: { passkeyChallenge: true } });
  if (!row?.passkeyChallenge) return null;
  const taken = await db.session.updateMany({
    where: { id: sessionId, passkeyChallenge: row.passkeyChallenge, passkeyPurpose: purpose, passkeyExpiresAt: { gt: new Date() } },
    data: { passkeyChallenge: null, passkeyPurpose: null, passkeyExpiresAt: null },
  });
  return taken.count === 1 ? row.passkeyChallenge : null;
}

// Why an answer was refused, for the server log: the library's own message, cut short. It can
// name the request (used up by then) or the site, never a key or a signature.
function logRefusal(step: Purpose, userId: string, error: unknown): void {
  console.warn("passkey answer refused", { step, userId, error: error instanceof Error ? error.message.slice(0, 200) : "not verified" });
}

// ---------------------------------------------------------------------------------------------
// Adding a device (security page). The caller has checked requireAdmin() and the authenticator code.

export async function startPasskeyRegistration(sessionId: string): Promise<PublicKeyCredentialCreationOptionsJSON | null> {
  const user = await findAdminSession(sessionId);
  if (!user) return null;
  const options = await generateRegistrationOptions({
    rpName: "Apolles",
    rpID: site().rpID,
    userName: user.email,
    userDisplayName: user.name,
    userID: new TextEncoder().encode(user.id),
    timeout: PASSKEY_REQUEST_MS,
    attestationType: "none",
    excludeCredentials: user.passkeys.map(descriptor),
    authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
    supportedAlgorithmIDs: ALGORITHMS,
  });
  await saveRequest(sessionId, "register", options.challenge);
  return options;
}

export type PasskeyRegistrationResult = "OK" | "WRONG" | "EXPIRED" | "ALREADY_ADDED" | "TOO_MANY" | "UNAVAILABLE";

export async function finishPasskeyRegistration(sessionId: string, response: RegistrationResponseJSON, name: string): Promise<PasskeyRegistrationResult> {
  const user = await findAdminSession(sessionId);
  if (!user) return "UNAVAILABLE";
  const challenge = await takeRequest(sessionId, "register");
  if (challenge === null) return "EXPIRED";

  const { rpID, origin } = site();
  let credential;
  try {
    const result = await verifyRegistrationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
      supportedAlgorithmIDs: ALGORITHMS,
    });
    if (!result.verified) {
      logRefusal("register", user.id, null);
      return "WRONG";
    }
    credential = result.registrationInfo.credential;
  } catch (error) {
    logRefusal("register", user.id, error);
    return "WRONG";
  }

  const added = new Date();
  try {
    const result = await db.$transaction(async (tx) => {
      // The user row is locked, so two devices added at the same moment cannot pass the limit.
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id} FOR UPDATE`;
      if ((await tx.adminPasskey.count({ where: { userId: user.id } })) >= MAX_PASSKEYS) return "TOO_MANY";
      const passkey = await tx.adminPasskey.create({
        data: {
          userId: user.id,
          credentialId: credential.id,
          publicKey: new Uint8Array(credential.publicKey),
          counter: credential.counter,
          transports: credential.transports ?? [],
          name,
        },
        select: { id: true },
      });
      await audit(user.id, "admin.passkey.add", "AdminPasskey", passkey.id, undefined, { deviceName: name }, tx);
      return "OK";
    });
    if (result === "OK") await notifyPasskeyAdded({ email: user.email, name: user.name, deviceName: name, at: added, securityUrl: `${origin}/admin/security` });
    return result;
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") return "ALREADY_ADDED";
    throw error;
  }
}

export type PasskeyRow = { id: string; name: string; createdAt: Date; lastUsedAt: Date | null };

// At most MAX_PASSKEYS rows, so no pages.
export async function listPasskeys(userId: string): Promise<PasskeyRow[]> {
  return db.adminPasskey.findMany({
    where: { userId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: MAX_PASSKEYS,
    select: { id: true, name: true, createdAt: true, lastUsedAt: true },
  });
}

export async function hasPasskeys(userId: string): Promise<boolean> {
  return (await db.adminPasskey.count({ where: { userId } })) > 0;
}

export async function atPasskeyLimit(userId: string): Promise<boolean> {
  return (await db.adminPasskey.count({ where: { userId } })) >= MAX_PASSKEYS;
}

// Only the admin's own device. False: no such device (any more). Every other session opened with a
// fingerprint or face ends too: a removed device may be a stolen one that is still signed in.
export async function removePasskey(userId: string, passkeyId: string, currentSessionId: string): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const passkey = await tx.adminPasskey.findFirst({ where: { id: passkeyId, userId }, select: { name: true } });
    if (!passkey) return false;
    const removed = await tx.adminPasskey.deleteMany({ where: { id: passkeyId, userId } });
    if (removed.count !== 1) return false;
    await audit(userId, "admin.passkey.remove", "AdminPasskey", passkeyId, { deviceName: passkey.name }, undefined, tx);
    await tx.session.deleteMany({ where: { userId, passkeyVerified: true, id: { not: currentSessionId } } });
    return true;
  });
}

// ---------------------------------------------------------------------------------------------
// Sign-in step 2

export type PasskeyStart =
  | { status: "OK"; options: PublicKeyCredentialRequestOptionsJSON }
  | { status: "LOCKED" | "UNAVAILABLE"; options?: undefined };

export async function startPasskeySignIn(sessionId: string): Promise<PasskeyStart> {
  const user = await findAdminSession(sessionId);
  if (!user || user.passkeys.length === 0) return { status: "UNAVAILABLE" };
  if (isLocked(user.lockedUntil)) return { status: "LOCKED" };
  const options = await generateAuthenticationOptions({
    rpID: site().rpID,
    timeout: PASSKEY_REQUEST_MS,
    userVerification: "required",
    allowCredentials: user.passkeys.map(descriptor),
  });
  await saveRequest(sessionId, "sign-in", options.challenge);
  return { status: "OK", options };
}

export type PasskeyCheckResult = "OK" | "WRONG" | "EXPIRED" | "LOCKED" | "UNAVAILABLE";

// Thrown inside the transaction to roll it back.
class Refused extends Error {
  readonly result: PasskeyCheckResult;
  constructor(result: PasskeyCheckResult) {
    super(result);
    this.result = result;
  }
}

export async function finishPasskeySignIn(sessionId: string, response: AuthenticationResponseJSON): Promise<PasskeyCheckResult> {
  const user = await findAdminSession(sessionId);
  if (!user) return "UNAVAILABLE";
  if (isLocked(user.lockedUntil)) return "LOCKED";
  const challenge = await takeRequest(sessionId, "sign-in");
  if (challenge === null) return "EXPIRED";

  // Only this admin's own devices.
  const passkey = await db.adminPasskey.findFirst({ where: { userId: user.id, credentialId: response.id } });
  if (!passkey) return "WRONG";

  const { rpID, origin } = site();
  let newCounter: number;
  try {
    const result = await verifyAuthenticationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
      credential: { id: passkey.credentialId, publicKey: new Uint8Array(passkey.publicKey), counter: Number(passkey.counter) },
    });
    if (!result.verified) {
      logRefusal("sign-in", user.id, null);
      return "WRONG";
    }
    newCounter = result.authenticationInfo.newCounter;
  } catch (error) {
    logRefusal("sign-in", user.id, error);
    return "WRONG";
  }

  try {
    return await db.$transaction(async (tx) => {
      const now = new Date();
      // Fails when the device was removed or used elsewhere since it was read.
      const used = await tx.adminPasskey.updateMany({
        where: { id: passkey.id, userId: user.id, counter: passkey.counter },
        data: { counter: newCounter, lastUsedAt: now },
      });
      if (used.count !== 1) throw new Refused("WRONG");
      // Only while the second step is not locked. Locks the row, so a lock set by parallel wrong
      // codes is seen. failedLogins stays as it is (see the top of this file).
      const unlocked = await tx.user.updateMany({
        where: { id: user.id, role: "ADMIN", status: "ACTIVE", ...notLockedAt(now) },
        data: { lockedUntil: null },
      });
      if (unlocked.count !== 1) throw new Refused("LOCKED");
      const marked = await tx.session.updateMany({
        where: { id: sessionId, userId: user.id, expiresAt: { gt: now } },
        data: { totpVerifiedAt: now, passkeyVerified: true },
      });
      if (marked.count !== 1) throw new Refused("UNAVAILABLE");
      await audit(user.id, "user.sign-in", "User", user.id, undefined, { secondStep: "passkey", deviceName: passkey.name }, tx);
      return "OK" as const;
    });
  } catch (error) {
    if (error instanceof Refused) return error.result;
    throw error;
  }
}
