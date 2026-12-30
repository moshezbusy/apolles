import { generateSecret } from "otplib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/server/db";
import { createUser } from "@/server/users";
import { resetTestDb } from "@/test/db";
import { SoftPasskey } from "@/test/passkey";
import { sendEmail } from "@/server/email/port";
import { createSession, getSession } from "@/server/auth/session";
import {
  MAX_PASSKEYS,
  PASSKEY_REQUEST_MS,
  finishPasskeyRegistration,
  finishPasskeySignIn,
  listPasskeys,
  removePasskey,
  startPasskeyRegistration,
  startPasskeySignIn,
} from "@/server/auth/passkeys";

vi.mock("@/server/email/port", () => ({ sendEmail: vi.fn() }));

const ORIGIN = "https://staging.example.com";

async function admin(email = "admin@example.com") {
  const user = await createUser({ email, name: "Admin", role: "ADMIN" });
  await db.user.update({ where: { id: user.id }, data: { totpSecret: generateSecret(), totpConfirmedAt: new Date() } });
  return user;
}

async function session(userId: string): Promise<{ id: string; token: string }> {
  const token = await createSession(userId, { verified: true });
  return { id: (await getSession(token))!.sessionId, token };
}

async function register(userId: string, device: SoftPasskey, name = "Office laptop") {
  const s = await session(userId);
  const options = await startPasskeyRegistration(s.id);
  return finishPasskeyRegistration(s.id, device.register(options!.challenge), name);
}

const verified = async (id: string) => (await db.session.findUniqueOrThrow({ where: { id } })).totpVerifiedAt !== null;

describe("admin passkeys", () => {
  beforeEach(async () => {
    vi.stubEnv("APP_URL", `${ORIGIN}/`);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.mocked(sendEmail).mockReset();
    await resetTestDb();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  describe("adding a device", () => {
    it("asks for a verified user on this site and saves only the public part", async () => {
      const user = await admin();
      const s = await session(user.id);
      const options = await startPasskeyRegistration(s.id);
      expect(options!.rp).toEqual({ id: "staging.example.com", name: "Apolles" });
      expect(options!.authenticatorSelection?.userVerification).toBe("required");
      expect(options!.attestation).toBe("none");
      const device = new SoftPasskey(ORIGIN);
      expect(await finishPasskeyRegistration(s.id, device.register(options!.challenge), "Office laptop")).toBe("OK");
      expect(await listPasskeys(user.id)).toEqual([{ id: expect.any(String), name: "Office laptop", createdAt: expect.any(Date), lastUsedAt: null }]);
      const log = await db.auditLog.findFirstOrThrow({ where: { action: "admin.passkey.add" } });
      expect(log).toMatchObject({ actorUserId: user.id, after: { deviceName: "Office laptop" } });
    });

    it("tells the admin by email; a mail problem does not undo the device", async () => {
      const user = await admin();
      await register(user.id, new SoftPasskey(ORIGIN));
      expect(sendEmail).toHaveBeenCalledTimes(1);
      const email = vi.mocked(sendEmail).mock.calls[0]![0];
      expect(email).toMatchObject({ to: "admin@example.com", subject: "A device was added to your Apolles account" });
      expect(email.text).toContain("Office laptop");
      expect(email.text).toContain(`${ORIGIN}/admin/security`);

      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.mocked(sendEmail).mockRejectedValueOnce(new Error("mail is down"));
      expect(await register(user.id, new SoftPasskey(ORIGIN), "Phone")).toBe("OK");
      expect(await listPasskeys(user.id)).toHaveLength(2);
    });

    it("the same device is offered as already known, and refused a second time", async () => {
      const user = await admin();
      const device = new SoftPasskey(ORIGIN);
      await register(user.id, device);
      const s = await session(user.id);
      const options = await startPasskeyRegistration(s.id);
      expect(options!.excludeCredentials?.map((c) => c.id)).toEqual([device.id.toString("base64url")]);
      expect(await finishPasskeyRegistration(s.id, device.register(options!.challenge), "Again")).toBe("ALREADY_ADDED");
      expect(await listPasskeys(user.id)).toHaveLength(1);
    });

    it.each([
      ["another site", { origin: "https://evil.example" }],
      ["another site id", { rpId: "evil.example" }],
      ["no fingerprint, face or PIN", { userVerified: false }],
      ["another request", { challenge: "b3RoZXI" }],
    ])("refuses an answer with %s", async (_what, tamper) => {
      const user = await admin();
      const s = await session(user.id);
      const options = await startPasskeyRegistration(s.id);
      expect(await finishPasskeyRegistration(s.id, new SoftPasskey(ORIGIN).register(options!.challenge, tamper), "X")).toBe("WRONG");
      expect(await listPasskeys(user.id)).toHaveLength(0);
    });

    it("a request works once, expires, and one made for signing in does not add a device", async () => {
      const user = await admin();
      const s = await session(user.id);
      const first = await startPasskeyRegistration(s.id);
      await finishPasskeyRegistration(s.id, new SoftPasskey(ORIGIN).register(first!.challenge), "One");
      expect(await finishPasskeyRegistration(s.id, new SoftPasskey(ORIGIN).register(first!.challenge), "Two")).toBe("EXPIRED");

      const late = await startPasskeyRegistration(s.id);
      await db.session.update({ where: { id: s.id }, data: { passkeyExpiresAt: new Date(Date.now() - 1) } });
      expect(await finishPasskeyRegistration(s.id, new SoftPasskey(ORIGIN).register(late!.challenge), "Late")).toBe("EXPIRED");

      const signIn = await startPasskeySignIn(s.id);
      expect(await finishPasskeyRegistration(s.id, new SoftPasskey(ORIGIN).register(signIn.options!.challenge), "Mix")).toBe("EXPIRED");
      expect(await listPasskeys(user.id)).toHaveLength(1);
    });

    it(`at most ${MAX_PASSKEYS} devices`, async () => {
      const user = await admin();
      await db.adminPasskey.createMany({
        data: Array.from({ length: MAX_PASSKEYS }, (_, i) => ({ userId: user.id, credentialId: `c${i}`, publicKey: new Uint8Array([1]), name: `D${i}` })),
      });
      expect(await register(user.id, new SoftPasskey(ORIGIN))).toBe("TOO_MANY");
    });

    it("not for an admin without the authenticator app", async () => {
      const user = await createUser({ email: "new@example.com", name: "New", role: "ADMIN" });
      expect(await startPasskeyRegistration((await session(user.id)).id)).toBeNull();
    });
  });

  describe("signing in", () => {
    async function ready() {
      const user = await admin();
      const device = new SoftPasskey(ORIGIN);
      await register(user.id, device);
      return { user, device, s: await session(user.id) };
    }

    it("a right answer finishes the sign-in, marks it as a passkey sign-in and writes it to the log; the count of wrong codes stays", async () => {
      const { user, device, s } = await ready();
      await db.user.update({ where: { id: user.id }, data: { failedLogins: 2 } });
      const { options } = await startPasskeySignIn(s.id);
      expect(options!.userVerification).toBe("required");
      expect(options!.allowCredentials?.map((c) => c.id)).toEqual([device.id.toString("base64url")]);
      expect(await finishPasskeySignIn(s.id, device.signIn(options!.challenge))).toBe("OK");
      expect(await getSession(s.token)).toMatchObject({ totpVerifiedAt: expect.any(Date), passkeyVerified: true });
      // Otherwise a device plus the password could restart the 3 tries at the code again and again.
      expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).failedLogins).toBe(2);
      expect((await listPasskeys(user.id))[0]!.lastUsedAt).not.toBeNull();
      expect(await db.auditLog.findFirst({ where: { action: "user.sign-in" } })).toMatchObject({ after: { secondStep: "passkey", deviceName: "Office laptop" } });
    });

    it.each([
      ["another site", { origin: "https://evil.example" }],
      ["another site id", { rpId: "evil.example" }],
      ["no fingerprint, face or PIN", { userVerified: false }],
      ["another request", { challenge: "b3RoZXI" }],
    ])("refuses an answer with %s, without counting toward the code lockout", async (_what, tamper) => {
      const { user, device, s } = await ready();
      const { options } = await startPasskeySignIn(s.id);
      expect(await finishPasskeySignIn(s.id, device.signIn(options!.challenge, tamper))).toBe("WRONG");
      expect(await verified(s.id)).toBe(false);
      expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).failedLogins).toBe(0);
    });

    it("refuses a signature made by another key under a known device id", async () => {
      const { device, s } = await ready();
      const { options } = await startPasskeySignIn(s.id);
      const forged = new SoftPasskey(ORIGIN).signIn(options!.challenge);
      const id = device.id.toString("base64url");
      expect(await finishPasskeySignIn(s.id, { ...forged, id, rawId: id })).toBe("WRONG");
      expect(await verified(s.id)).toBe(false);
    });

    it("refuses a copied device (its counter went back)", async () => {
      const { device, s, user } = await ready();
      await db.adminPasskey.updateMany({ where: { userId: user.id }, data: { counter: 9 } });
      const { options } = await startPasskeySignIn(s.id);
      expect(await finishPasskeySignIn(s.id, device.signIn(options!.challenge, { counter: 5 }))).toBe("WRONG");
      expect(await verified(s.id)).toBe(false);
    });

    it("another admin's device does not open this admin's session", async () => {
      const { s } = await ready();
      const other = await admin("other@example.com");
      const otherDevice = new SoftPasskey(ORIGIN);
      await register(other.id, otherDevice);
      const { options } = await startPasskeySignIn(s.id);
      expect(await finishPasskeySignIn(s.id, otherDevice.signIn(options!.challenge))).toBe("WRONG");
      expect(await verified(s.id)).toBe(false);
    });

    it("an answer works once, only in the session that asked, and only in time", async () => {
      const { user, device, s } = await ready();
      const { options } = await startPasskeySignIn(s.id);
      const elsewhere = await session(user.id);
      const answer = device.signIn(options!.challenge);
      expect(await finishPasskeySignIn(elsewhere.id, answer)).toBe("EXPIRED");
      const both = await Promise.all([finishPasskeySignIn(s.id, answer), finishPasskeySignIn(s.id, answer)]);
      expect(both.sort()).toEqual(["EXPIRED", "OK"]);

      const late = await startPasskeySignIn(elsewhere.id);
      const row = await db.session.findUniqueOrThrow({ where: { id: elsewhere.id } });
      expect(row.passkeyExpiresAt!.getTime()).toBeLessThanOrEqual(Date.now() + PASSKEY_REQUEST_MS);
      await db.session.update({ where: { id: elsewhere.id }, data: { passkeyExpiresAt: new Date(Date.now() - 1) } });
      expect(await finishPasskeySignIn(elsewhere.id, device.signIn(late.options!.challenge))).toBe("EXPIRED");
      expect(await verified(elsewhere.id)).toBe(false);
    });

    it("the 15-minute lock after wrong codes also stops the device", async () => {
      const { user, device, s } = await ready();
      const { options } = await startPasskeySignIn(s.id);
      await db.user.update({ where: { id: user.id }, data: { lockedUntil: new Date(Date.now() + 60_000) } });
      expect(await finishPasskeySignIn(s.id, device.signIn(options!.challenge))).toBe("LOCKED");
      expect(await startPasskeySignIn(s.id)).toEqual({ status: "LOCKED" });
      expect(await verified(s.id)).toBe(false);
    });

    it("a suspended admin or a removed device cannot sign in", async () => {
      const { user, device, s } = await ready();
      const a = await startPasskeySignIn(s.id);
      await db.user.update({ where: { id: user.id }, data: { status: "SUSPENDED" } });
      expect(await finishPasskeySignIn(s.id, device.signIn(a.options!.challenge))).toBe("UNAVAILABLE");
      await db.user.update({ where: { id: user.id }, data: { status: "ACTIVE" } });

      const b = await startPasskeySignIn(s.id);
      await removePasskey(user.id, (await listPasskeys(user.id))[0]!.id, s.id);
      expect(await finishPasskeySignIn(s.id, device.signIn(b.options!.challenge))).toBe("WRONG");
      expect(await startPasskeySignIn(s.id)).toEqual({ status: "UNAVAILABLE" });
      expect(await verified(s.id)).toBe(false);
    });
  });

  it("removing: only the admin's own device, with a log row", async () => {
    const user = await admin();
    const other = await admin("other@example.com");
    await register(user.id, new SoftPasskey(ORIGIN));
    const [passkey] = await listPasskeys(user.id);
    const here = (await session(user.id)).id;
    expect(await removePasskey(other.id, passkey!.id, here)).toBe(false);
    expect(await listPasskeys(user.id)).toHaveLength(1);
    expect(await removePasskey(user.id, passkey!.id, here)).toBe(true);
    expect(await removePasskey(user.id, passkey!.id, here)).toBe(false);
    expect(await db.auditLog.count({ where: { action: "admin.passkey.remove" } })).toBe(1);
  });

  it("removing ends the other sessions opened with a device, not this one or those opened with a code", async () => {
    const user = await admin();
    const device = new SoftPasskey(ORIGIN);
    await register(user.id, device);
    const open = async () => {
      const s = await session(user.id);
      const { options } = await startPasskeySignIn(s.id);
      expect(await finishPasskeySignIn(s.id, device.signIn(options!.challenge))).toBe("OK");
      return s;
    };
    const [stolen, here, withCode] = [await open(), await open(), await session(user.id)];
    await removePasskey(user.id, (await listPasskeys(user.id))[0]!.id, here.id);
    expect(await getSession(stolen.token)).toBeNull();
    expect(await getSession(here.token)).not.toBeNull();
    expect(await getSession(withCode.token)).not.toBeNull();
  });
});
