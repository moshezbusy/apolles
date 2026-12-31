import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { generate } from "otplib";
import { latestSetPasswordLink, latestSignInCode } from "./support/mail";
import { ADMIN_FILE, type E2eAdmin } from "./support/paths";
import { solidPng } from "./support/png";

// The whole plan-1 flow, in one browser session per role:
//   1. admin signs in with TOTP          4. admin confirms a USD 1,000.00 top-up
//   2. admin creates agency + agent      5. agent reloads: USD 1,000.00 and one top-up row
//   3. agent sets password, signs in,    6. agent opening /admin ends at /login or a 404
//      sees USD 0.00                     7. admin signs out: /admin then goes to /login
//                                        8. agent signs out: /balance then goes to /login
// The admin signs in once only: a TOTP code is accepted once per 30-second step.

const AGENT_EMAIL = "agent@test.local";
const AGENT_PASSWORD = "Tr4vel-ab"; // not one of the common passwords the rule refuses

function readAdmin(): E2eAdmin {
  return JSON.parse(readFileSync(ADMIN_FILE, "utf8")) as E2eAdmin;
}

// Yesterday in UTC: never "in the future" for the top-up form, whatever the time zone.
function yesterday(): string {
  return new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
}

// Picks a day (ISO date, this month or the one before) in a DateField as a person does: open the
// calendar, go back a month if the day is not in the month shown, click the day. The field must
// then show that day.
async function pickDate(scope: Locator, label: string, iso: string): Promise<void> {
  const day = new Date(`${iso}T00:00:00Z`);
  const monthTitle = day.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  const field = scope.getByLabel(label);
  await field.click();
  const calendar = scope.getByRole("dialog", { name: "Choose a date" });
  await expect(calendar.getByRole("grid")).toBeVisible();
  const month = calendar.getByRole("grid", { name: monthTitle, exact: true });
  if (!(await month.isVisible())) await calendar.getByRole("button", { name: "Previous month" }).click();
  await month.getByText(String(day.getUTCDate()), { exact: true }).click();
  await expect(calendar).toBeHidden();
  await expect(field).toContainText(iso.split("-").reverse().join("/"));
}

// Opens the header's agency menu: the button with the agency's name (the hidden phone menu has
// the name too, as a title).
async function openAgencyMenu(page: Page): Promise<void> {
  await page.getByRole("banner").locator("summary").filter({ hasText: "Test Travel" }).click();
}

async function signIn(page: Page, email: string, password: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("foundation: admin creates an agency, tops it up, the agent sees the balance", async ({ browser }) => {
  test.setTimeout(240_000);
  const admin = readAdmin();
  const adminContext = await browser.newContext();
  const agentContext = await browser.newContext();
  const adminPage = await adminContext.newPage();
  const agentPage = await agentContext.newPage();

  await test.step("1. the admin signs in with TOTP", async () => {
    await signIn(adminPage, admin.email, admin.password);
    await expect(adminPage).toHaveURL(/\/admin\/2fa$/);
    await adminPage.getByLabel("6-digit code").fill(await generate({ secret: admin.totpSecret }));
    await adminPage.getByRole("button", { name: "Continue" }).click();
    await expect(adminPage).toHaveURL(/\/admin\/agencies$/);
    await expect(adminPage.getByRole("heading", { name: "Agencies" })).toBeVisible();
  });

  await test.step("2. the admin creates agency Test Travel with agent@test.local", async () => {
    await adminPage.getByRole("link", { name: "New agency" }).click();
    await adminPage.getByLabel("Agency name").fill("Test Travel");
    await adminPage.getByLabel("Country (2-letter code, e.g. IL)").fill("IL");
    await adminPage.getByLabel("Agent name").fill("Test Agent");
    await adminPage.getByLabel("Agent email").fill(AGENT_EMAIL);
    await adminPage.getByRole("button", { name: "Create agency" }).click();
    await expect(adminPage).toHaveURL(/\/admin\/agencies$/);
    await expect(adminPage.getByRole("row", { name: /Test Travel/ })).toBeVisible();
  });

  await test.step("3. the agent sets a password, signs in with the email code and sees USD 0.00", async () => {
    await expect.poll(() => latestSetPasswordLink(AGENT_EMAIL), { timeout: 15_000 }).not.toBeNull();
    const link = latestSetPasswordLink(AGENT_EMAIL) ?? "";
    await agentPage.goto(link);
    await expect(agentPage.getByRole("heading", { name: "Set your password" })).toBeVisible();
    await agentPage.getByLabel("New password").fill(AGENT_PASSWORD);
    await agentPage.getByLabel("Confirm password").fill(AGENT_PASSWORD);
    await agentPage.getByRole("button", { name: "Save password" }).click();
    await expect(agentPage).toHaveURL(/\/login\?reset=1$/);

    await signIn(agentPage, AGENT_EMAIL, AGENT_PASSWORD);
    // A device Apolles does not know yet: the 6-digit code from the email comes first.
    await expect(agentPage).toHaveURL(/\/login\/verify$/);
    await expect.poll(() => latestSignInCode(AGENT_EMAIL), { timeout: 15_000 }).not.toBeNull();
    await agentPage.getByLabel("6-digit code").fill(latestSignInCode(AGENT_EMAIL) ?? "");
    await agentPage.getByRole("button", { name: "Verify and sign in" }).click();
    await expect(agentPage).toHaveURL(/\/search$/);
    await agentPage.goto("/balance");
    await expect(agentPage.getByRole("region", { name: "Available balance" })).toContainText("USD 0.00");
    await expect(agentPage.getByRole("banner")).toContainText("USD 0.00");
  });

  await test.step("4. the admin confirms a USD 1,000.00 top-up", async () => {
    await adminPage.getByRole("row", { name: /Test Travel/ }).getByRole("link", { name: "Wallet" }).click();
    const topup = adminPage.locator("section").filter({
      has: adminPage.getByRole("heading", { name: "Bank top-up" }),
    });
    await topup.getByLabel("Amount (USD)").fill("1,000.00");
    await topup.getByLabel("Bank's transfer reference (from the bank statement)").fill("BT-E2E-0001");
    await pickDate(topup, "Received on", yesterday());
    await topup.getByRole("button", { name: "Review" }).click();
    await expect(topup).toContainText("Confirm top-up of USD 1,000.00 to Test Travel?");
    await topup.getByRole("button", { name: "Confirm top-up" }).click();
    await expect(topup.getByRole("status")).toHaveText("Top-up of USD 1,000.00 recorded.");
  });

  await test.step("5. the agent reloads and sees USD 1,000.00 and one top-up row", async () => {
    await agentPage.reload();
    await expect(agentPage.getByRole("region", { name: "Available balance" })).toContainText("USD 1,000.00");
    await expect(agentPage.getByRole("banner")).toContainText("USD 1,000.00");
    const history = agentPage.getByRole("region", { name: "History" });
    await expect(history.locator("tbody tr")).toHaveCount(1);
    await expect(history.locator("tbody tr").filter({ hasText: "Top-up · bank transfer" })).toHaveCount(1);
    await expect(history.locator("tbody tr")).toContainText("+USD 1,000.00");
  });

  await test.step("5b. the agent fills in the agency details and uploads a logo", async () => {
    await openAgencyMenu(agentPage);
    await agentPage.getByRole("banner").getByRole("link", { name: "Agency settings" }).click();
    await expect(agentPage).toHaveURL(/\/settings$/);
    await agentPage.getByLabel("Business email").fill("office@test-travel.example");
    await agentPage.getByLabel("Phone").fill("+972 50 123 4567");
    await agentPage.getByRole("button", { name: "Save changes" }).click();
    const details = agentPage.getByRole("region", { name: "Agency details" });
    await expect(details.getByRole("status")).toHaveText("Changes saved.");

    await agentPage.getByLabel("Upload a logo").setInputFiles({
      name: "logo.png",
      mimeType: "image/png",
      buffer: solidPng(320, 100),
    });
    await agentPage.getByRole("button", { name: "Upload logo" }).click();
    const logoSection = agentPage.getByRole("region", { name: "Agency logo" });
    await expect(logoSection.getByRole("status")).toHaveText("Logo saved.");
    const logo = agentPage.getByRole("img", { name: "Test Travel logo" });
    await expect(logo).toBeVisible();
    await expect.poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(320);

    await agentPage.reload();
    await expect(agentPage.getByLabel("Phone")).toHaveValue("+972 50 123 4567");
  });

  await test.step("5c. the agent searches Paris, filters, opens a hotel and sees its rates and policies", async () => {
    await agentPage.getByRole("banner").getByRole("link", { name: "Search", exact: true }).click();
    await expect(agentPage.getByRole("heading", { name: "Hotel search" })).toBeVisible();
    await agentPage.getByRole("combobox", { name: "Destination" }).fill("Par");
    await agentPage.getByRole("option", { name: /Paris, Ile-de-France, France/ }).click();
    await agentPage.getByRole("button", { name: "Search" }).click();
    await expect(agentPage.getByText("3 properties found")).toBeVisible();

    // The filters apply on their own once typing stops (UX review 2026-12-12).
    await agentPage.getByLabel("Hotel name").fill("Lumiere");
    await expect(agentPage.getByText("1 property found")).toBeVisible();

    await agentPage.getByRole("link", { name: "Choose room" }).click();
    await expect(agentPage.getByRole("heading", { name: /Hotel Lumiere/ })).toBeVisible();
    const rooms = agentPage.getByRole("region", { name: /Room options/ });
    await expect(rooms).toContainText("Non-refundable");
    await expect(rooms).toContainText("Free cancellation until");
    await expect(rooms).toContainText("Bed type is a request and not guaranteed.");
    await expect(rooms).toContainText("Taxes and fees");
    await expect(rooms).toContainText("Paid at the property, not included in the total");
    await expect(agentPage.getByRole("region", { name: "Policies" })).toContainText("Know before you go");

    await agentPage.getByRole("link", { name: "← Back to hotels" }).click();
    await expect(agentPage.getByText("1 property found")).toBeVisible();
  });

  await test.step("5d. the agent books a free-cancellation room from the balance, then cancels it", async () => {
    await agentPage.getByRole("link", { name: "Choose room" }).click();
    const rooms = agentPage.getByRole("region", { name: /Room options/ });
    // Rates are sorted by price: the second is the free-cancellation Superior King Room.
    await rooms.getByRole("button", { name: "Book", exact: true }).nth(1).click();
    await expect(agentPage.getByRole("heading", { name: "Guest details" })).toBeVisible();
    const givens = agentPage.getByLabel("Given name");
    const families = agentPage.getByLabel("Family name");
    await givens.nth(0).fill("Dana");
    await families.nth(0).fill("Levi");
    await givens.nth(1).fill("Avi");
    await families.nth(1).fill("Levi");
    await agentPage.getByLabel("Email").fill("dana@example.com");
    await agentPage.getByLabel("Country code").fill("972");
    await agentPage.getByLabel("Phone number").fill("50 123 4567");
    await agentPage.getByRole("button", { name: "Continue to review" }).click();

    await expect(agentPage.getByRole("heading", { name: "Review and book" })).toBeVisible();
    await expect(agentPage.getByText("Bed type is a request and not guaranteed.")).toBeVisible();
    await agentPage.getByRole("checkbox").check();
    await agentPage.getByRole("button", { name: /^Book and pay USD [\d,.]+ from balance$/ }).click();

    await expect(agentPage.getByRole("heading", { name: /Booking APL-/ })).toBeVisible();
    await expect(agentPage.getByText("Confirmed", { exact: true })).toBeVisible();
    await expect(agentPage.getByRole("banner")).not.toContainText("USD 1,000.00"); // paid from the balance
    const voucherHref = await agentPage.getByRole("link", { name: "Download voucher (PDF)" }).getAttribute("href");
    const voucher = await agentPage.request.get(voucherHref!);
    expect(voucher.headers()["content-type"]).toBe("application/pdf");
    expect((await voucher.body()).subarray(0, 5).toString()).toBe("%PDF-");

    await agentPage.getByRole("checkbox", { name: "I understand that cancelling is final" }).check();
    await agentPage.getByRole("button", { name: "Cancel this booking" }).click();
    await expect(agentPage.getByRole("status")).toContainText("The booking is cancelled");
    await expect(agentPage.getByRole("banner")).toContainText("USD 1,000.00"); // refunded in full

    await agentPage.getByRole("banner").getByRole("link", { name: "Bookings" }).click();
    await expect(agentPage.getByRole("table")).toContainText("Cancelled");
  });

  await test.step("6. the agent opening /admin ends at /login or a 404", async () => {
    const response = await agentPage.goto("/admin");
    const atLogin = new URL(agentPage.url()).pathname === "/login";
    expect(atLogin || response?.status() === 404).toBe(true);
  });

  await test.step("7. the admin signs out with the header button; /admin then goes to /login", async () => {
    await adminPage.getByRole("banner").getByRole("button", { name: "Sign out" }).click();
    await expect(adminPage).toHaveURL(/\/login$/);
    await adminPage.goto("/admin");
    await expect(adminPage).toHaveURL(/\/login$/);
  });

  await test.step("8. the agent signs out from the agency menu; /balance then goes to /login", async () => {
    // Step 6 did not end the agent's session: the agent is still signed in here.
    await agentPage.goto("/balance");
    await expect(agentPage).toHaveURL(/\/balance$/);
    const banner = agentPage.getByRole("banner");
    await openAgencyMenu(agentPage);
    await banner.getByRole("button", { name: "Sign out" }).click();
    await expect(agentPage).toHaveURL(/\/login$/);
    const response = await agentPage.goto("/balance");
    // The sign-in address remembers the page that was asked for.
    await expect(agentPage).toHaveURL(/\/login\?next=%2Fbalance$/);
    // Every page refuses to be framed by another site.
    expect(response?.headers()["x-frame-options"]).toBe("DENY");
    expect(response?.headers()["content-security-policy"]).toBe("frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'");
  });

  await adminContext.close();
  await agentContext.close();
});
