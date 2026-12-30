import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { generate } from "otplib";
import { ADMIN_FILE, type E2eAdmin } from "./support/paths";

// An admin adds this device on the security page, then signs in with password and fingerprint.
// Chromium's virtual authenticator plays the device's fingerprint reader.

async function passwordStep(page: Page, admin: E2eAdmin): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(admin.email);
  await page.getByLabel("Password", { exact: true }).fill(admin.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/admin\/2fa$/);
}

test("admin adds this device and signs in with a fingerprint", async ({ page, context }) => {
  const admin = JSON.parse(readFileSync(ADMIN_FILE, "utf8")) as E2eAdmin;
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  const useDevice = page.getByRole("button", { name: "Use fingerprint or face" });

  await test.step("no device yet: only the code; then the device is added", async () => {
    await passwordStep(page, admin);
    await expect(useDevice).toHaveCount(0);
    // The code of the next 30 seconds: another test may have used the current one.
    await page.getByLabel("6-digit code").fill(await generate({ secret: admin.totpSecret, epoch: Math.floor(Date.now() / 1000) + 30 }));
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page).toHaveURL(/\/admin\/agencies$/);
    await page.goto("/admin/security");
    await page.getByLabel("Device name").fill("E2E laptop");
    await page.getByRole("button", { name: "Add this device" }).click();
    await expect(page.getByRole("listitem").filter({ hasText: "E2E laptop" })).toContainText("Not used yet");
  });

  await test.step("a fingerprint the device does not recognise does not sign in", async () => {
    await context.clearCookies();
    await passwordStep(page, admin);
    await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: false });
    await useDevice.click();
    await expect(page.getByRole("alert").filter({ hasText: "Fingerprint or face was not used" })).toBeVisible();
    await expect(page).toHaveURL(/\/admin\/2fa$/);
  });

  await test.step("the right fingerprint signs in", async () => {
    await cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified: true });
    await useDevice.click();
    await expect(page).toHaveURL(/\/admin\/agencies$/);
  });

  await test.step("removing the device takes the button away", async () => {
    await page.goto("/admin/security");
    await page.getByRole("button", { name: "Remove E2E laptop" }).click();
    await page.getByRole("button", { name: "Remove device" }).click();
    await expect(page.getByText("E2E laptop")).toHaveCount(0);
    await context.clearCookies();
    await passwordStep(page, admin);
    await expect(useDevice).toHaveCount(0);
  });
});
