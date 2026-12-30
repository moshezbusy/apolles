import { generate, generateSecret } from "otplib";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { verifyTotpAction } from "@/app/admin/2fa/actions";
import { finishPasskeySignInAction, startPasskeySignInAction } from "@/app/admin/2fa/passkey-actions";
import { createRecoveryCodesAction } from "@/app/admin/security/actions";
import { finishPasskeyRegistrationAction, removePasskeyAction, startPasskeyRegistrationAction } from "@/app/admin/security/passkey-actions";
import { requireAdmin } from "@/server/auth/guards";
import { SESSION_COOKIE, createSession, getSession } from "@/server/auth/session";
import { db } from "@/server/db";
import { MAX_PASSKEYS } from "@/server/auth/passkeys";
import { RATE_LIMITS } from "@/server/rate-limit";
import { createUser } from "@/server/users";
import { resetTestDb } from "@/test/db";
import { SoftPasskey } from "@/test/passkey";
import { seedRateLimit } from "@/test/rate-limit";

const jar = new Map<string, string>();

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.7" }),
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    set: (name: string, value: string, options: Record<string, unknown>) => {
      if (options.maxAge === 0) jar.delete(name);
      else jar.set(name, value);
    },
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/server/email/port", () => ({ sendEmail: vi.fn() }));

const ORIGIN = "https://staging.example.com";
const SECRET = generateSecret();
const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
};
const nextCode = (ahead = 0) => generate({ secret: SECRET, epoch: Math.floor(Date.now() / 1000) + ahead });

let adminId: string;
const passwordStep = async () => void jar.set(SESSION_COOKIE, await createSession(adminId, { verified: true }));

// Signed in with the code (a "fresh" session), then this device added.
async function withDevice(): Promise<SoftPasskey> {
  await passwordStep();
  await expect(verifyTotpAction(null, form({ code: await nextCode() }))).rejects.toThrow("NEXT_REDIRECT");
  const device = new SoftPasskey(ORIGIN);
  const started = await startPasskeyRegistrationAction("");
  if ("error" in started) throw new Error(started.error);
  expect(await finishPasskeyRegistrationAction(device.register(started.options.challenge), " Work phone ")).toEqual({ ok: true });
  return device;
}

async function signInWith(device: SoftPasskey) {
  const started = await startPasskeySignInAction();
  if ("error" in started) throw new Error(started.error);
  return finishPasskeySignInAction(device.signIn(started.options.challenge));
}

describe("admin sign-in with a fingerprint or face", () => {
  beforeEach(async () => {
    vi.stubEnv("APP_URL", ORIGIN);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    jar.clear();
    await resetTestDb();
    adminId = (await createUser({ email: "admin@example.com", name: "Admin", role: "ADMIN" })).id;
    await db.user.update({ where: { id: adminId }, data: { totpSecret: SECRET, totpConfirmedAt: new Date() } });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("password, then the device: fully signed in with a new session token; the old one stops working", async () => {
    const device = await withDevice();
    await passwordStep();
    const before = jar.get(SESSION_COOKIE)!;
    await expect(requireAdmin()).rejects.toThrow("NEXT_REDIRECT:/admin/2fa");
    await expect(signInWith(device)).rejects.toThrow(/^NEXT_REDIRECT:\/admin$/);
    expect(await requireAdmin()).toEqual({ userId: adminId });
    expect(jar.get(SESSION_COOKIE)).not.toBe(before);
    expect(await getSession(before)).toBeNull();
  });

  it("the device alone is not enough: without the password step both actions go to sign-in", async () => {
    const device = await withDevice();
    jar.clear();
    await expect(startPasskeySignInAction()).rejects.toThrow("NEXT_REDIRECT:/login");
    await expect(finishPasskeySignInAction(device.signIn("x"))).rejects.toThrow("NEXT_REDIRECT:/login");
  });

  it("the 6-digit code still works for an admin with a device", async () => {
    await withDevice();
    await passwordStep();
    await expect(verifyTotpAction(null, form({ code: await nextCode(30) }))).rejects.toThrow(/^NEXT_REDIRECT:\/admin$/);
  });

  it("a wrong or malformed answer: an error, still not signed in", async () => {
    await withDevice();
    await passwordStep();
    const wrong = { error: "This device was not accepted. Try again, or use the 6-digit code." };
    expect(await signInWith(new SoftPasskey(ORIGIN))).toEqual(wrong);
    for (const bad of [null, "x", {}, { id: "a", rawId: "a", type: "public-key", response: {}, extra: 1 }]) expect(await finishPasskeySignInAction(bad)).toEqual(wrong);
    await expect(requireAdmin()).rejects.toThrow("NEXT_REDIRECT:/admin/2fa");
  });

  it("locked after wrong codes: the session ends", async () => {
    await withDevice();
    await passwordStep();
    await db.user.update({ where: { id: adminId }, data: { lockedUntil: new Date(Date.now() + 60_000) } });
    expect(await startPasskeySignInAction()).toEqual({ error: "Too many wrong codes. Wait 15 minutes, then sign in again.", locked: true });
    expect(await getSession(jar.get(SESSION_COOKIE)!)).toBeNull();
  });

  it("shares the per-IP limit of the 6-digit code", async () => {
    const device = await withDevice();
    await passwordStep();
    await db.rateLimitBucket.deleteMany();
    await seedRateLimit("totp:ip:203.0.113.7", RATE_LIMITS.totp.limit, RATE_LIMITS.totp.windowMs);
    expect(await signInWith(device)).toEqual({ error: "Too many sign-in attempts from your network. Try again in 15 minutes." });
    await expect(requireAdmin()).rejects.toThrow("NEXT_REDIRECT:/admin/2fa");
  });

  it("adding a device: needs the code later on, and always after a sign-in with a device", async () => {
    const device = await withDevice();
    const needsCode = { error: "Enter a new 6-digit code from your authenticator app to add a device.", needCode: true };
    await db.session.updateMany({ data: { totpVerifiedAt: new Date(Date.now() - 11 * 60_000) } });
    expect(await startPasskeyRegistrationAction("")).toEqual(needsCode);

    await passwordStep();
    await expect(signInWith(device)).rejects.toThrow(/^NEXT_REDIRECT:\/admin$/);
    expect(await startPasskeyRegistrationAction("")).toEqual(needsCode);
    expect(await createRecoveryCodesAction(null, new FormData())).toMatchObject({ status: "error" });
    expect(await startPasskeyRegistrationAction(await nextCode(30))).toHaveProperty("options.challenge");
  });

  it("adding: a missing, long or multi-line name is refused and the request is kept for another try", async () => {
    await withDevice();
    const started = await startPasskeyRegistrationAction("");
    if ("error" in started) throw new Error(started.error);
    const answer = new SoftPasskey(ORIGIN).register(started.options.challenge);
    for (const name of ["", "  ", "x".repeat(41), "a\nb", null]) expect(await finishPasskeyRegistrationAction(answer, name)).toEqual({ error: "Enter a name for this device, up to 40 characters." });
    expect(await finishPasskeyRegistrationAction(answer, "Phone")).toEqual({ ok: true });
  });

  it("adding: names in Hebrew or with emoji are fine, and a connection type we do not know is dropped", async () => {
    await withDevice();
    for (const name of ["המחשב של דנה\u200f", "👩\u200d💻 laptop"]) {
      const started = await startPasskeyRegistrationAction("");
      if ("error" in started) throw new Error(started.error);
      const answer = new SoftPasskey(ORIGIN).register(started.options.challenge);
      const transports = ["internal", "telepathy"];
      expect(await finishPasskeyRegistrationAction({ ...answer, response: { ...answer.response, transports } }, name)).toEqual({ ok: true });
      expect((await db.adminPasskey.findFirstOrThrow({ where: { name } })).transports).toEqual(["internal"]);
    }
  });

  it("at the limit the form is gone, and no code is used up", async () => {
    await withDevice();
    await db.adminPasskey.createMany({
      data: Array.from({ length: MAX_PASSKEYS - 1 }, (_, i) => ({ userId: adminId, credentialId: `c${i}`, publicKey: new Uint8Array([1]), name: `D${i}` })),
    });
    const full = "You can add up to 10 devices. Remove one first.";
    await db.session.updateMany({ data: { totpVerifiedAt: new Date(Date.now() - 11 * 60_000) } });
    expect(await startPasskeyRegistrationAction("000000")).toEqual({ error: full });
    expect((await db.user.findUniqueOrThrow({ where: { id: adminId } })).failedLogins).toBe(0);
    const { default: Page } = await import("./admin/security/page");
    const html = renderToStaticMarkup(await Page());
    expect(html).toContain(full);
    expect(html).not.toContain("Add this device");
  });

  it("half-signed-in admins and agents cannot add or remove devices", async () => {
    await withDevice();
    const { id } = await db.adminPasskey.findFirstOrThrow();
    const refused = async (to: string) => {
      await expect(startPasskeyRegistrationAction("")).rejects.toThrow(to);
      await expect(finishPasskeyRegistrationAction({}, "X")).rejects.toThrow(to);
      await expect(removePasskeyAction(id)).rejects.toThrow(to);
    };
    await passwordStep();
    await refused("NEXT_REDIRECT:/admin/2fa");
    const agency = await db.agency.create({ data: { name: "Sunrise", country: "IL", bankReference: "APL-1" } });
    const agent = await createUser({ email: "agent@example.com", name: "Agent", role: "AGENT", agencyId: agency.id });
    jar.set(SESSION_COOKIE, await createSession(agent.id, { verified: true }));
    await refused("NEXT_REDIRECT");
    await expect(startPasskeySignInAction()).rejects.toThrow("NEXT_REDIRECT");
    expect(await db.adminPasskey.count()).toBe(1);
  });

  it("the sign-in page offers the device only when there is one; the code form is always there", async () => {
    const { default: Page } = await import("./admin/2fa/page");
    await passwordStep();
    const without = renderToStaticMarkup(await Page());
    expect(without).not.toContain("fingerprint");
    await withDevice();
    await passwordStep();
    const html = renderToStaticMarkup(await Page());
    expect(html).toContain(">Use fingerprint or face</button>");
    for (const page of [without, html]) expect(page).toContain('name="code"');
  });

  it("the security page lists the devices; removing takes the button off the sign-in page", async () => {
    const { default: Page } = await import("./admin/security/page");
    await withDevice();
    const html = renderToStaticMarkup(await Page());
    expect(html).toContain("Fingerprint or face sign-in");
    expect(html).toContain("Work phone");
    expect(html).toContain("Not used yet");
    expect(html).toContain(">Add this device</button>");
    await removePasskeyAction((await db.adminPasskey.findFirstOrThrow()).id);
    expect(renderToStaticMarkup(await Page())).not.toContain("Work phone");
    await passwordStep();
    const { default: SignIn } = await import("./admin/2fa/page");
    expect(renderToStaticMarkup(await SignIn())).not.toContain("Use fingerprint or face");
  });
});
