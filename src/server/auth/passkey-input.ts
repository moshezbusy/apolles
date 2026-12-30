import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { z } from "zod";
import { PASSKEY_NAME_MAX } from "@/server/auth/passkeys";

// What the browser sends after the fingerprint prompt. Exactly the fields the library's browser
// part builds, each capped; anything else is refused. The signature itself is checked in
// passkeys.ts. Fields the server does not use are checked and then dropped.
const base64url = (max: number) => z.string().min(1).max(max).regex(/^[A-Za-z0-9_-]+$/);
const unused = z.record(z.string(), z.unknown()).optional();

const TRANSPORTS = ["ble", "cable", "hybrid", "internal", "nfc", "smart-card", "usb"] as const;

const common = {
  id: base64url(1400),
  rawId: base64url(1400),
  type: z.literal("public-key"),
  clientExtensionResults: unused,
  authenticatorAttachment: z.enum(["platform", "cross-platform"]).optional(),
};

const registration = z
  .object({
    ...common,
    response: z
      .object({
        attestationObject: base64url(20_000),
        clientDataJSON: base64url(4_000),
        // A hint only. Kinds this list does not know yet are dropped, not refused.
        transports: z
          .array(z.string().max(40))
          .max(20)
          .transform((kinds) => TRANSPORTS.filter((kind) => kinds.includes(kind)))
          .optional(),
        publicKeyAlgorithm: z.number().optional(),
        publicKey: base64url(4_000).optional(),
        authenticatorData: base64url(20_000).optional(),
      })
      .strict(),
  })
  .strict();

const authentication = z
  .object({
    ...common,
    response: z
      .object({
        authenticatorData: base64url(8_000),
        clientDataJSON: base64url(4_000),
        signature: base64url(8_000),
        userHandle: z.string().max(200).optional(),
      })
      .strict(),
  })
  .strict();

export function parseRegistration(input: unknown): RegistrationResponseJSON | null {
  const parsed = registration.safeParse(input);
  if (!parsed.success) return null;
  const { id, rawId, type, response } = parsed.data;
  const { attestationObject, clientDataJSON, transports } = response;
  return { id, rawId, type, clientExtensionResults: {}, response: { attestationObject, clientDataJSON, ...(transports ? { transports } : {}) } };
}

export function parseAuthentication(input: unknown): AuthenticationResponseJSON | null {
  const parsed = authentication.safeParse(input);
  if (!parsed.success) return null;
  const { id, rawId, type, response } = parsed.data;
  const { authenticatorData, clientDataJSON, signature } = response;
  return { id, rawId, type, clientExtensionResults: {}, response: { authenticatorData, clientDataJSON, signature } };
}

// The name the admin gives the device: one line, no control or invisible characters except the
// joiners and direction marks (U+200C to U+200F) that emoji and Hebrew use.
const name = z.string().trim().min(1).max(PASSKEY_NAME_MAX).regex(/^[\P{C}\u200C-\u200F]+$/u);
export function parsePasskeyName(input: unknown): string | null {
  const parsed = name.safeParse(input);
  return parsed.success ? parsed.data : null;
}

export const passkeyId = z.string().min(1).max(64);
