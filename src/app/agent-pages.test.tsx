import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requireAgent } from "@/server/auth/guards";
import { db } from "@/server/db";
import { credit, placeHold } from "@/server/wallet/ledger";
import { resetTestDb } from "@/test/db";
import { Header } from "@/components/Header";

vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  usePathname: vi.fn(() => null), // the header marks the open section (NavSection.tsx)
}));
vi.mock("@/server/auth/guards", () => ({ requireAgent: vi.fn() }));

const BANK_ENV = {
  BANK_DETAILS_BENEFICIARY: "Apolles Test Ltd",
  BANK_DETAILS_BANK_NAME: "Test Bank",
  BANK_DETAILS_ACCOUNT_NUMBER: "000111222",
  BANK_DETAILS_IBAN: "IL000000000000000000000",
  BANK_DETAILS_SWIFT: "TESTILIT",
} as const;

const NOTE = "The amount is added to your balance once Apolles confirms the transfer, usually within 1 to 3 business days.";

async function createAgency(name: string, bankReference: string): Promise<string> {
  return (await db.agency.create({ data: { name, country: "IL", bankReference } })).id;
}

function signInAs(agencyId: string): void {
  vi.mocked(requireAgent).mockResolvedValue({ userId: "user-1", agencyId });
}

async function renderBalance(shown?: string): Promise<string> {
  const { default: BalancePage } = await import("./(agent)/balance/page");
  return renderToStaticMarkup(
    await BalancePage({ searchParams: Promise.resolve(shown === undefined ? {} : { shown }) }),
  );
}

async function renderLayout(): Promise<string> {
  const { default: AgentLayout } = await import("./(agent)/layout");
  return renderToStaticMarkup(await AgentLayout({ children: <p>page body</p> }));
}

// The visible text of the element with this id, up to its </section> (tags stripped).
function textOf(html: string, id: string): string {
  const start = html.indexOf(`id="${id}"`);
  const open = start === -1 ? -1 : html.indexOf(">", start);
  const end = open === -1 ? -1 : html.indexOf("</section>", open);
  if (end === -1) return "";
  return html.slice(open + 1, end).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

// Table body rows as "|cell|cell|...|" (header row left out).
function rowsOf(html: string): string[] {
  return [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)]
    .map((m) => (m[1] ?? "").replace(/<[^>]+>/g, "|").replace(/\|+/g, "|"))
    .slice(1);
}

describe("Header", () => {
  const html = renderToStaticMarkup(<Header agencyName="Test Travel" balanceCents={100000} />);

  // The phone Menu (plan 9): the panel of the <details data-menu="nav"> whose summary is "Menu".
  const phoneMenu = /<details[^>]*data-menu="nav"[^>]*>\s*<summary[^>]*aria-label="Menu"[\s\S]*?<\/details>/.exec(html)?.[0] ?? "";

  it("has a Menu for phones, hidden from lg up, with the four sections and the agency's pages", () => {
    expect(phoneMenu).toMatch(/<details[^>]*class="[^"]*lg:hidden/);
    for (const href of ["/search", "/quotes", "/bookings", "/reporting", "/balance", "/settings"]) {
      expect(phoneMenu, href).toContain(`href="${href}"`);
    }
    expect(phoneMenu).toMatch(/<form[^>]*action="\/logout"/);
    expect(phoneMenu).toContain("Test Travel");
  });

  // Owner decision 2026-12-08 (calmer design): four plain words, no dropdowns or chevrons.
  it("the bar is four plain links: Search, Quotes, Bookings, Reporting; only the agency menu opens", () => {
    const nav = /<nav aria-label="Main"[\s\S]*?<\/nav>/.exec(html)?.[0] ?? "";
    expect([...nav.matchAll(/<a[^>]*href="([^"]+)"[^>]*>([^<]+)</g)].map((m) => `${m[1]} ${m[2]}`)).toEqual(["/search Search", "/quotes Quotes", "/bookings Bookings", "/reporting Reporting"]);
    expect(nav).not.toContain("<details");
    expect(nav).not.toContain("▾");
    const menus = [...html.matchAll(/<details[^>]*>/g)].map((m) => m[0]);
    expect(menus).toHaveLength(2); // the agency menu and the phone Menu
    for (const tag of menus) expect(tag).toMatch(/data-menu="nav"/);
  });

  // Owner decision 2026-12-11: "apolles" with a neon dot; screen readers hear "Apolles".
  it("shows the apolles wordmark with its neon dot", () => {
    const wordmark = /<a [^>]*href="\/search"[^>]*><span [^>]*>apolles<span [^>]*>\.<\/span><\/span><\/a>/.exec(html)?.[0] ?? "";
    expect(wordmark).toContain('aria-label="Apolles"');
    expect(wordmark).toMatch(/<span aria-hidden="true" class="text-accent">\.<\/span>/);
  });

  it("draws the header dark", () => {
    expect(html).toMatch(/<header class="[^"]*\bbg-night\b/);
  });

  it("Quotes shows how many quotes have a new client selection", () => {
    const withNew = renderToStaticMarkup(<Header agencyName="Test Travel" balanceCents={0} newSelections={2} />);
    const nav = /<nav aria-label="Main"[\s\S]*?<\/nav>/.exec(withNew)?.[0] ?? "";
    expect(nav).toMatch(/href="\/quotes"[\s\S]*2 new/);
    expect(html).not.toContain(" new<");
  });

  it("shows the balance chip of the mockup: the amount with a small 'Balance' label", () => {
    const chip = [...html.matchAll(/<a[^>]*href="\/balance"[^>]*>[\s\S]*?<\/a>/g)].map((m) => m[0]).find((a) => a.includes("USD")) ?? "";
    expect(chip).toContain("USD 1,000.00");
    expect(chip).toMatch(/>Balance</);
  });

  it("shows the agency's initials in an avatar next to its name", () => {
    expect(html).toMatch(/aria-hidden="true"[^>]*>TT</);
  });

  it("keeps the agency name readable by screen readers on phones (sr-only, not display:none)", () => {
    // The agency menu (the header also has the Quotes menu).
    const summary = [...html.matchAll(/<summary[^>]*>[\s\S]*?<\/summary>/g)].map((m) => m[0]).find((s) => s.includes("Test Travel")) ?? "";
    expect(summary).toMatch(/<span class="[^"]*sr-only[^"]*">Test Travel<\/span>/);
    expect(summary).not.toMatch(/class="hidden[^"]*">Test Travel</);
  });

  it("shows the balance as a link to /balance", () => {
    expect(html).toMatch(/<a[^>]*href="\/balance"[^>]*>[^<]*USD 1,000.00/);
  });

  it("has an agency menu with Balance & top-ups and a Sign out POST form to /logout", () => {
    expect(html).toContain("Test Travel");
    expect(html).toMatch(/<a[^>]*href="\/balance"[^>]*>Balance &amp; top-ups<\/a>/);
    expect(html).toMatch(/<form[^>]*method="post"[^>]*action="\/logout"|<form[^>]*action="\/logout"[^>]*method="post"/);
    expect(html).toMatch(/<button[^>]*type="submit"[^>]*>Sign out<\/button>/);
  });
});

describe("agent pages", () => {
  let agencyId: string;

  beforeEach(async () => {
    await resetTestDb();
    vi.mocked(requireAgent).mockReset();
    agencyId = await createAgency("Test Travel", "APL-1042");
    signInAs(agencyId);
    Object.assign(process.env, BANK_ENV);
  });

  afterEach(() => {
    for (const name of Object.keys(BANK_ENV)) delete process.env[name];
  });

  describe("(agent) layout", () => {
    it("checks the agent session and shows the header with the agency's name and balance", async () => {
      await credit({ agencyId, type: "TOPUP_BANK", amountCents: 123456, reason: "t", idempotencyKey: "t-1" });
      const html = await renderLayout();
      expect(requireAgent).toHaveBeenCalledTimes(1);
      expect(html).toContain("Test Travel");
      expect(html).toMatch(/<a[^>]*href="\/balance"[^>]*>[^<]*USD 1,234.56/);
      expect(html).toContain("<p>page body</p>");
    });

    it("no agent session → redirect to /login", async () => {
      vi.mocked(requireAgent).mockRejectedValue(new Error("NEXT_REDIRECT:/login"));
      await expect(renderLayout()).rejects.toThrow("NEXT_REDIRECT:/login");
    });
  });

  describe("/balance", () => {
    it("checks the agent session itself", async () => {
      await renderBalance();
      expect(requireAgent).toHaveBeenCalledTimes(1);
      vi.mocked(requireAgent).mockRejectedValue(new Error("NEXT_REDIRECT:/login"));
      await expect(renderBalance()).rejects.toThrow("NEXT_REDIRECT:/login");
    });

    it("agent with no entries sees USD 0.00 available and held", async () => {
      const html = await renderBalance();
      expect(textOf(html, "available-balance")).toBe("Available balance USD 0.00");
      expect(textOf(html, "held-balance")).toBe("Held for bookings USD 0.00");
      expect(html).toContain("No transactions yet.");
    });

    it("shows balance, held amount and each row with label, signed amount and balance after", async () => {
      await credit({ agencyId, type: "TOPUP_BANK", amountCents: 100000, reason: "t", idempotencyKey: "t-1" });
      await db.ledgerEntry.updateMany({ where: { agencyId }, data: { createdAt: new Date("2026-11-01T10:00:00Z") } });
      await placeHold({ agencyId, amountCents: 30000, bookingRef: "BK-1", idempotencyKey: "h-1" });

      const html = await renderBalance();
      expect(textOf(html, "available-balance")).toBe("Available balance USD 700.00");
      expect(textOf(html, "held-balance")).toBe("Held for bookings USD 300.00");

      const rows = rowsOf(html);
      expect(rows).toHaveLength(2);
      // Each row: its booking (no booking of this agency has BK-1: no link) and its reason.
      expect(rows[0]).toMatch(/\|Hold\|Booking \|BK-1\|.*\|-USD 300.00\|USD 700.00\|/);
      expect(rows[1]).toMatch(/\|2026-11-01 10:00 UTC\|Top-up · bank transfer\|t\|\+USD 1,000.00\|USD 1,000.00\|/);
    });

    it("labels every entry type", async () => {
      const { TYPE_LABEL } = await import("./(agent)/balance/labels");
      expect(TYPE_LABEL).toEqual({
        TOPUP_BANK: "Top-up · bank transfer",
        HOLD: "Hold",
        HOLD_RELEASE: "Hold released",
        CHARGE: "Booking charge",
        REFUND: "Refund",
        PAYOUT: "Payout",
        ADJUSTMENT: "Adjustment",
      });
    });

    it("shows only the signed-in agency's entries", async () => {
      const otherId = await createAgency("Other Travel", "APL-2000");
      await credit({ agencyId: otherId, type: "REFUND", amountCents: 777, reason: "o", idempotencyKey: "o-1" });
      const html = await renderBalance();
      expect(html).not.toContain("USD 7.77");
      expect(html).not.toContain("APL-2000");
      expect(html).toContain("No transactions yet.");
    });

    it("shows the bank transfer details, the agency's reference and the note; no card top-up", async () => {
      const html = await renderBalance();
      const section = textOf(html, "bank-transfer");
      for (const [label, value] of [
        ["Beneficiary", BANK_ENV.BANK_DETAILS_BENEFICIARY],
        ["Bank", BANK_ENV.BANK_DETAILS_BANK_NAME],
        ["Account number", BANK_ENV.BANK_DETAILS_ACCOUNT_NUMBER],
        ["IBAN", BANK_ENV.BANK_DETAILS_IBAN],
        ["SWIFT", BANK_ENV.BANK_DETAILS_SWIFT],
      ]) {
        expect(section).toContain(`${label} ${value}`);
      }
      expect(section).toContain("Your reference: APL-1042");
      expect(html).toContain(NOTE);
      expect(html).not.toMatch(/card/i);
    });

    it("leaves out bank details that are not configured", async () => {
      delete process.env.BANK_DETAILS_IBAN;
      delete process.env.BANK_DETAILS_SWIFT;
      const section = textOf(await renderBalance(), "bank-transfer");
      expect(section).toContain("Beneficiary Apolles Test Ltd");
      expect(section).not.toContain("IBAN");
      expect(section).not.toContain("SWIFT");
      expect(section).toContain("Your reference: APL-1042");
    });

    it("no bank details set up at all: says so and whom to ask, never an empty box", async () => {
      for (const name of Object.keys(BANK_ENV)) delete process.env[name];
      const section = textOf(await renderBalance(), "bank-transfer");
      expect(section).toContain("The bank details for top-ups are not set up yet. Contact Apolles support");
      expect(section).toContain("Your reference: APL-1042");
    });

    it("a row of one of the agency's bookings links to it", async () => {
      await db.user.create({ data: { id: "user-1", email: "agent@test.local", name: "Agent", role: "AGENT", agencyId } });
      const booking = await db.booking.create({
        data: {
          reference: "APL-LINK0001", agencyId, userId: "user-1", status: "CONFIRMED", propertyId: "1", hotelName: "Hotel", hotelCity: "Paris", roomId: "r", roomName: "Room", rateId: "x",
          bedGroupId: "b", bedDescription: "Bed", checkin: "2027-04-10", checkout: "2027-04-12", adults: 2, childAges: [], leadGivenName: "Dana", leadFamilyName: "Levi", leadEmail: "d@example.com",
          leadPhone: "+972 501234567", guests: [], refundable: true, totalMinor: 30000, currency: "USD", price: {}, cancelPenalties: [], nonrefundableDateRanges: [], priceCheckToken: "t",
        },
      });
      await credit({ agencyId, type: "TOPUP_BANK", amountCents: 100000, reason: "t", idempotencyKey: "t-1" });
      await placeHold({ agencyId, amountCents: 30000, bookingRef: "APL-LINK0001", idempotencyKey: "h-1" });
      expect(await renderBalance()).toContain(`href="/bookings/${booking.id}"`);
    });

    it("Load more shows the next rows below the ones already shown", async () => {
      await db.ledgerEntry.createMany({
        data: Array.from({ length: 51 }, (_, i) => ({
          agencyId,
          type: "TOPUP_BANK" as const,
          amountCents: 100,
          reason: "seed",
          idempotencyKey: `seed-${i}`,
          createdAt: new Date(Date.UTC(2026, 0, 1) + i * 60_000),
        })),
      });
      const html = await renderBalance();
      const next = /href="\/balance\?shown=(\d+)#history"[^>]*>Load more/.exec(html)?.[1];
      expect(next).toBe("100");
      const both = await renderBalance(next);
      expect(both).not.toContain("Load more");
      expect(rowsOf(html)).toHaveLength(50);
      expect(rowsOf(html)[0]).toMatch(/\|\+USD 1.00\|USD 51.00\|$/);
      // The first 50 again, and the oldest row below them: its balance after is its own amount.
      expect(rowsOf(both)).toHaveLength(51);
      expect(rowsOf(both)[0]).toBe(rowsOf(html)[0]);
      expect(rowsOf(both)[50]).toMatch(/^\|2026-01-01 00:00 UTC\|Top-up · bank transfer\|seed\|\+USD 1.00\|USD 1.00\|$/);
      // A number that is not one shows the first page.
      expect(rowsOf(await renderBalance("x"))).toHaveLength(50);
    });
  });
});
