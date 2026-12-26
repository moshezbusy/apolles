import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requireAgent } from "@/server/auth/guards";
import { db } from "@/server/db";
import { startSearch } from "@/server/search/search";
import type { Offer } from "@/server/supplier/types";
import { credit, getBalance } from "@/server/wallet/ledger";
import { formatUsd } from "@/lib/money";
import { resetTestDb } from "@/test/db";

vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  useRouter: vi.fn(() => ({ replace: vi.fn() })),
  usePathname: vi.fn(() => "/book/new"),
  useSearchParams: vi.fn(() => new URLSearchParams()),
}));
vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers({ "user-agent": "TestBrowser/1.0" })),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/server/auth/guards", () => ({ requireAgent: vi.fn() }));

function signInAs(agencyId: string): void {
  vi.mocked(requireAgent).mockResolvedValue({ userId: `u-${agencyId}`, agencyId });
}
function iso(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}
function form(fields: Record<string, string | string[]>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) for (const v of [value].flat()) data.append(key, v);
  return data;
}
async function redirectOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    const m = /NEXT_REDIRECT:(.+)$/.exec((error as Error).message);
    if (m) return m[1]!;
    throw error;
  }
  throw new Error("no redirect");
}

async function seed(balance = 500_000) {
  for (const id of ["A", "B"]) {
    await db.agency.create({ data: { id, name: `Agency ${id}`, country: "IL", bankReference: `APL-${id}` } });
    await db.user.create({ data: { id: `u-${id}`, email: `${id}@t.local`, name: id, role: "AGENT", agencyId: id } });
  }
  if (balance > 0) await credit({ agencyId: "A", type: "TOPUP_BANK", amountCents: balance, reason: "test", idempotencyKey: "seed" });
  await db.destination.create({ data: { id: "paris", name: "Paris", nameFull: "Paris, France", type: "city", countryCode: "FR", propertyCount: 1, seenRunId: "r" } });
  await db.property.create({ data: { id: "11", name: "Hotel 11", city: "Paris", countryCode: "FR", rank: 1, expediaCollect: true, active: true, catalogSeenRunId: "r" } });
  await db.destinationProperty.create({ data: { destinationId: "paris", propertyId: "11" } });
  const { snapshotId } = await startSearch({ agencyId: "A", userId: "u-A", supplierContext: {} }, { destinationId: "paris", checkin: iso(30), checkout: iso(32), rooms: [{ adults: 2, childAges: [6] }] });
  const hotel = await db.searchHotel.findFirstOrThrow({ where: { snapshotId } });
  return { snapshotId, offers: hotel.offers as unknown as Offer[] };
}

const guestFields = {
  r0_given_0: "Dana",
  r0_family_0: "Levi",
  r0_given_1: "Avi",
  r0_family_1: "Levi",
  r0_given_2: "Noa",
  r0_family_2: "Levi",
  leadEmail: "dana@example.com",
  phoneCountry: "972",
  phoneNumber: "50-123-4567",
};

async function draftFor(snapshotId: string, offer: Offer): Promise<string> {
  const { createDraftAction } = await import("./(agent)/book/actions");
  const to = await redirectOf(createDraftAction(null, form({ s: snapshotId, p: "11", r: offer.rateId, b: offer.bedGroups[0]!.id, ...guestFields })));
  return to.replace("/book/", "");
}

describe("booking screens", () => {
  beforeEach(async () => {
    await resetTestDb();
    vi.stubEnv("SUPPLIER_MODE", "fake");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("guest details (10): a field for every guest, children with their age, no price from the browser", async () => {
    signInAs("A");
    const { snapshotId, offers } = await seed();
    const { default: GuestPage } = await import("./(agent)/book/new/page");
    const offer = offers[1]!;
    const html = renderToStaticMarkup(await GuestPage({ searchParams: Promise.resolve({ s: snapshotId, p: "11", r: offer.rateId, b: offer.bedGroups[1]!.id }) }));
    expect(html).toContain("Guest details");
    expect(html).toContain('name="r0_given_2"');
    expect(html).toContain("Child 1 (age 6)");
    expect(html).not.toContain("Room 1"); // one room: no room heading, as before plan 10
    expect(html).toContain("2 Twin Beds");
    expect(html).toContain("Bed type is a request and not guaranteed");
    expect(html).not.toMatch(/Choose from clients/i);
    expect(html).not.toContain("fake-11");
  });

  it("several rooms (plan 10): a section per room, the draft keeps each room's guests, review lists every room with its price", async () => {
    signInAs("A");
    await seed();
    const { snapshotId } = await startSearch(
      { agencyId: "A", userId: "u-A", supplierContext: {} },
      { destinationId: "paris", checkin: iso(30), checkout: iso(32), rooms: [{ adults: 2, childAges: [6] }, { adults: 1, childAges: [] }] },
    );
    const offer = ((await db.searchHotel.findFirstOrThrow({ where: { snapshotId } })).offers as unknown as Offer[])[1]!;
    const rate = { s: snapshotId, p: "11", r: offer.rateId, b: offer.bedGroups[0]!.id };
    const { default: GuestPage } = await import("./(agent)/book/new/page");
    const html = renderToStaticMarkup(await GuestPage({ searchParams: Promise.resolve(rate) }));
    expect(html).toContain("Room 1 · 2 adults, 1 child");
    expect(html).toContain("Room 2 · 1 adult");
    for (const field of ["r0_given_0", "r0_given_2", "r0_title_0", "r1_given_0", "r1_family_0", "r1_title_0"]) expect(html).toContain(`name="${field}"`);
    expect(html).not.toContain('name="r1_given_1"');
    expect(html.match(/name="leadEmail"/g)).toHaveLength(1); // one contact for the booking
    expect(html.match(/name="requestText"/g)).toHaveLength(1); // one special request for the booking

    const { createDraftAction } = await import("./(agent)/book/actions");
    // A room without its guest is refused and what was typed is kept.
    const missing = await createDraftAction(null, form({ ...rate, ...guestFields }));
    expect(missing).toMatchObject({ status: "error", message: "Enter a name for every guest.", values: { r0_given_0: "Dana" } });
    const id = (await redirectOf(createDraftAction(null, form({ ...rate, ...guestFields, r1_given_0: "Yossi", r1_family_0: "Cohen", r1_title_0: "MR" })))).replace("/book/", "");
    const rooms = await db.bookingRoom.findMany({ where: { bookingId: id }, orderBy: { index: "asc" } });
    expect(rooms.map((r) => [r.givenName, r.familyName, (r.guests as unknown[]).length])).toEqual([["Dana", "Levi", 3], ["Yossi", "Cohen", 1]]);
    expect((rooms[1]!.guests as { title?: string }[])[0]).toMatchObject({ title: "MR" });

    const { default: ReviewPage } = await import("./(agent)/book/[id]/page");
    const review = renderToStaticMarkup(await ReviewPage({ params: Promise.resolve({ id }) }));
    expect(review).toContain("Room 1 · 2 adults, 1 child");
    expect(review).toContain("Room 2 · 1 adult");
    expect(review).toContain("Noa Levi (child, age 6)");
    expect(review).toContain("Mr Yossi Cohen");
    const priced = await db.bookingRoom.findMany({ where: { bookingId: id }, orderBy: { index: "asc" } });
    for (const room of priced) expect(review).toContain(formatUsd(room.totalMinor));
    expect(review).toContain("2 rooms");
    // Another agency gets no rooms, and the rooms read for pages never carry the cancel link.
    const { getBookingRooms } = await import("@/server/booking/service");
    expect(await getBookingRooms("B", id)).toEqual([]);
    expect((await getBookingRooms("A", id))[0]).not.toHaveProperty("cancelLink");
  });

  it("guest details: another agency's search, or an expired one, asks to search again", async () => {
    signInAs("B");
    const { snapshotId, offers } = await seed();
    const { default: GuestPage } = await import("./(agent)/book/new/page");
    const html = renderToStaticMarkup(await GuestPage({ searchParams: Promise.resolve({ s: snapshotId, p: "11", r: offers[0]!.rateId, b: offers[0]!.bedGroups[0]!.id }) }));
    expect(html).toMatch(/expired/i);
  });

  it("the draft action keeps what was typed after an error", async () => {
    signInAs("A");
    const { snapshotId, offers } = await seed();
    const { createDraftAction } = await import("./(agent)/book/actions");
    const state = await createDraftAction(null, form({ s: snapshotId, p: "11", r: offers[0]!.rateId, b: offers[0]!.bedGroups[0]!.id, ...guestFields, r0_given_2: "" }));
    expect(state).toMatchObject({ status: "error", values: { r0_given_0: "Dana" } });
  });

  it("guest details: 'Choose from clients' fills the guests from the agency's own client only", async () => {
    signInAs("A");
    const { snapshotId, offers } = await seed();
    const mine = await db.client.create({ data: { agencyId: "A", firstName: "Daniel", lastName: "Levy", phone: "+972 50 123 4567", phoneDigits: "972501234567", email: "daniel@example.com", nationality: "IL" } });
    const theirs = await db.client.create({ data: { agencyId: "B", firstName: "Other", lastName: "Person", phone: "+1 212 555 0100", phoneDigits: "12125550100", nationality: "US" } });
    const { default: GuestPage } = await import("./(agent)/book/new/page");
    const rate = { s: snapshotId, p: "11", r: offers[0]!.rateId, b: offers[0]!.bedGroups[0]!.id };
    const html = renderToStaticMarkup(await GuestPage({ searchParams: Promise.resolve({ ...rate, client: mine.id }) }));
    expect(html).toContain("Choose from clients");
    expect(html).toContain('value="Daniel"');
    expect(html).toContain('value="daniel@example.com"');
    expect(html).toContain('value="501234567"');
    expect(html).not.toContain("Save the lead guest to Clients");
    const other = renderToStaticMarkup(await GuestPage({ searchParams: Promise.resolve({ ...rate, client: theirs.id }) }));
    expect(other).not.toContain("Other");
    expect(other).toContain("Save the lead guest to Clients");
  });

  it("guest details (10): steps, titles and special requests reach the booking", async () => {
    signInAs("A");
    const { snapshotId, offers } = await seed();
    const { default: GuestPage } = await import("./(agent)/book/new/page");
    const rate = { s: snapshotId, p: "11", r: offers[0]!.rateId, b: offers[0]!.bedGroups[0]!.id };
    const html = renderToStaticMarkup(await GuestPage({ searchParams: Promise.resolve(rate) }));
    for (const t of ["Guest details", "Review &amp; book", 'name="r0_title_0"', 'value="LATE_CHECKOUT"', 'name="requestText"']) expect(html).toContain(t);
    const { createDraftAction } = await import("./(agent)/book/actions");
    const data = form({ ...rate, ...guestFields, r0_title_0: "MRS", requestText: "Quiet room" });
    data.append("requests", "HIGH_FLOOR");
    const id = (await redirectOf(createDraftAction(null, data))).replace("/book/", "");
    expect(await db.booking.findUniqueOrThrow({ where: { id } })).toMatchObject({ specialRequest: "High floor. Quiet room" });
    const { default: ReviewPage } = await import("./(agent)/book/[id]/page");
    const review = renderToStaticMarkup(await ReviewPage({ params: Promise.resolve({ id }) }));
    expect(review).toContain("Mrs Dana Levi");
    expect(review).toContain("High floor. Quiet room");
  });

  it("'Save the lead guest to Clients' makes a client card", async () => {
    signInAs("A");
    const { snapshotId, offers } = await seed();
    const { createDraftAction } = await import("./(agent)/book/actions");
    await redirectOf(createDraftAction(null, form({ s: snapshotId, p: "11", r: offers[0]!.rateId, b: offers[0]!.bedGroups[0]!.id, ...guestFields, saveClient: "on" })));
    expect(await db.client.findFirst({ where: { agencyId: "A" } })).toMatchObject({ firstName: "Dana", lastName: "Levi", email: "dana@example.com", phoneDigits: "972501234567", nationality: "IL" });
  });

  it("review & book (11): price checked, breakdown, policies, guests with ages, balance and the terms box", async () => {
    signInAs("A");
    const { snapshotId, offers } = await seed();
    const id = await draftFor(snapshotId, offers[2]!);
    const { default: ReviewPage } = await import("./(agent)/book/[id]/page");
    const html = renderToStaticMarkup(await ReviewPage({ params: Promise.resolve({ id }) }));
    expect(html).toContain("Review and book");
    expect(html).toContain("Taxes and fees");
    expect(html).toContain("Paid at the property");
    expect(html).toContain("Dana Levi");
    expect(html).toContain("Noa Levi (child, age 6)");
    expect(html).not.toContain("Room 1"); // one room: no room list, as before plan 10
    expect(html).toContain("Supplier Terms &amp; Conditions");
    expect(html).toContain('name="acceptedTerms"');
    expect(html).toMatch(/Book and pay USD [\d,]+\.\d{2} from balance/);
    expect(html).toContain("After this booking");
    expect(html).toContain("Available balance");
    expect(html).not.toContain("fakebk-");
    // Owner decision 2026-12-08: the hotel's policies are folded behind "Show" (still all in one box, AP3);
    // the side stays in view and sums up net, profit and client price.
    expect(html).toMatch(/<section id="policies"[^>]*><h2[^>]*>Hotel policies<\/h2>[\s\S]*?<details[^>]*><summary[\s\S]*?>Show</);
    expect(html).toMatch(/<aside class="[^"]*lg:sticky/);
    const summary = /<dl data-sale-summary[\s\S]*?<\/dl>/.exec(html)?.[0] ?? "";
    for (const label of ["Net", "Your profit", "Client price"]) expect(summary).toContain(label);
  });

  it("selling price (11, 12, 13): saved for the agency's own booking, for reports only; the charge does not change", async () => {
    signInAs("A");
    const { snapshotId, offers } = await seed();
    const id = await draftFor(snapshotId, offers[2]!);
    const { default: ReviewPage } = await import("./(agent)/book/[id]/page");
    expect(renderToStaticMarkup(await ReviewPage({ params: Promise.resolve({ id }) }))).toContain("Add your selling price (optional)");
    const before = await db.booking.findUniqueOrThrow({ where: { id } });
    const { sellingPriceAction } = await import("./(agent)/bookings/[id]/actions");
    expect(await sellingPriceAction(null, form({ bookingId: id, markupType: "FIXED", markupValue: "50" }))).toEqual({ status: "success", message: "Selling price saved." });
    expect(await db.booking.findUniqueOrThrow({ where: { id } })).toMatchObject({ sellMarkupType: "FIXED", sellMarkupValue: 5000, totalMinor: before.totalMinor });
    signInAs("B");
    expect(await sellingPriceAction(null, form({ bookingId: id, markupType: "FIXED", markupValue: "1" }))).toEqual({ status: "error", message: "This booking was not found." });
    signInAs("A");
    expect(await sellingPriceAction(null, form({ bookingId: id, markupType: "FIXED", markupValue: "50", clear: "1" }))).toMatchObject({ status: "success" });
    expect(await db.booking.findUniqueOrThrow({ where: { id } })).toMatchObject({ sellMarkupType: null });
  });

  it("not enough balance: the page shows how much is missing and how to top up", async () => {
    signInAs("A");
    const { snapshotId, offers } = await seed(1_000);
    const id = await draftFor(snapshotId, offers[0]!);
    const { default: ReviewPage } = await import("./(agent)/book/[id]/page");
    const html = renderToStaticMarkup(await ReviewPage({ params: Promise.resolve({ id }) }));
    expect(html).toMatch(/Missing: USD [\d,]+\.\d{2}/);
    expect(html).toContain('href="/balance"');
  });

  it("book → confirmed summary (12) → cancel, with the wallet right at each step", async () => {
    signInAs("A");
    const { snapshotId, offers } = await seed();
    const id = await draftFor(snapshotId, offers[1]!);
    const { default: ReviewPage } = await import("./(agent)/book/[id]/page");
    renderToStaticMarkup(await ReviewPage({ params: Promise.resolve({ id }) })); // runs the price check
    const booking = await db.booking.findUniqueOrThrow({ where: { id } });
    const { bookAction } = await import("./(agent)/book/actions");
    expect(await redirectOf(bookAction(null, form({ bookingId: id, expectedTotal: String(booking.totalMinor), acceptedTerms: "on" })))).toBe(`/bookings/${id}`);
    expect(await getBalance("A")).toEqual({ balanceCents: 500_000 - booking.totalMinor, heldCents: 0 });

    const { default: SummaryPage } = await import("./(agent)/bookings/[id]/page");
    const html = renderToStaticMarkup(await SummaryPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }));
    expect(html).toContain(booking.reference);
    expect(html).toContain("Confirmed");
    expect(html).toContain("Hotel confirmation");
    // One room (plan 10): no rooms card, the room's hotel confirmation on the one line, the stay as before.
    expect(html).toContain(`H-${booking.reference.slice(-6)}`);
    expect(html).not.toContain("Room 1");
    expect(html).not.toContain(">Rooms<");
    expect(html).toContain("2 nights, 2 adults, 1 child");
    expect(html).toContain("Noa Levi (child, age 6)");
    expect(html).toContain("Cancel booking");
    expect(html).toContain(`href="/bookings/${id}/voucher"`);
    expect(html).toContain("Email to client"); // plan 8g
    const { GET: voucher } = await import("./(agent)/bookings/[id]/voucher/route");
    const pdf = await voucher(new Request(`http://localhost/bookings/${id}/voucher`), { params: Promise.resolve({ id }) });
    expect(pdf.headers.get("content-type")).toBe("application/pdf");
    // The client gets this file: its name does not say Apolles.
    expect(pdf.headers.get("content-disposition")).toMatch(/^attachment; filename="hotel-voucher-[A-Za-z0-9]+\.pdf"$/);
    expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");

    // The booking statement (not a tax invoice), for the agency only.
    expect(html).toContain(`href="/bookings/${id}/statement"`);
    const { GET: statement } = await import("./(agent)/bookings/[id]/statement/route");
    const st = await statement(new Request(`http://localhost/bookings/${id}/statement`), { params: Promise.resolve({ id }) });
    expect(st.headers.get("content-type")).toBe("application/pdf");
    signInAs("B");
    expect((await statement(new Request(`http://localhost/bookings/${id}/statement`), { params: Promise.resolve({ id }) })).status).toBe(404);
    signInAs("A");

    const { cancelAction } = await import("./(agent)/bookings/[id]/actions");
    // Without "I understand" nothing is cancelled.
    expect(await redirectOf(cancelAction(form({ bookingId: id, expectedCharge: "0" })))).toBe(`/bookings/${id}?notice=cancel_confirm`);
    expect((await db.booking.findUniqueOrThrow({ where: { id } })).status).toBe("CONFIRMED");
    expect(await redirectOf(cancelAction(form({ bookingId: id, expectedCharge: "0", confirmFinal: "on" })))).toBe(`/bookings/${id}?notice=cancelled`);
    expect((await db.booking.findUniqueOrThrow({ where: { id } })).status).toBe("CANCELLED");
    expect(await getBalance("A")).toEqual({ balanceCents: 500_000, heldCents: 0 });

    // UX review 2026-12-12, item 4: the cancelled booking says what happened to the money, has no
    // voucher and no selling price to edit, and its times are the agent's (Israel time).
    const after = renderToStaticMarkup(await SummaryPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }));
    expect(after).toContain("Not issued: the booking was cancelled");
    expect(after).not.toContain("Available once the booking is confirmed");
    expect(after).not.toContain("Your selling price");
    expect(after).toContain("Returned to balance");
    expect(after).toMatch(/Cancelled on [A-Z][a-z]{2} \d{1,2}, \d{4} at \d{2}:\d{2} \(Israel time\)/);
    expect(after).not.toContain("email not set yet");
  });

  it("several rooms (plan 10): the cancel box shows every room's charge added up, and cancelling cancels every room with one refund", async () => {
    signInAs("A");
    await seed();
    // Check-in in 2 days: free cancellation (until 3 days before) has ended, so each room has a charge.
    const { snapshotId } = await startSearch(
      { agencyId: "A", userId: "u-A", supplierContext: {} },
      { destinationId: "paris", checkin: iso(2), checkout: iso(4), rooms: [{ adults: 2, childAges: [6] }, { adults: 1, childAges: [] }] },
    );
    const offer = ((await db.searchHotel.findFirstOrThrow({ where: { snapshotId } })).offers as unknown as Offer[])[1]!;
    const { createDraftAction, bookAction } = await import("./(agent)/book/actions");
    const id = (await redirectOf(createDraftAction(null, form({ s: snapshotId, p: "11", r: offer.rateId, b: offer.bedGroups[0]!.id, ...guestFields, r1_given_0: "Yossi", r1_family_0: "Cohen" })))).replace("/book/", "");
    const { default: ReviewPage } = await import("./(agent)/book/[id]/page");
    renderToStaticMarkup(await ReviewPage({ params: Promise.resolve({ id }) })); // runs the price check
    const booking = await db.booking.findUniqueOrThrow({ where: { id } });
    expect(await redirectOf(bookAction(null, form({ bookingId: id, expectedTotal: String(booking.totalMinor), acceptedTerms: "on" })))).toBe(`/bookings/${id}`);

    const rooms = await db.bookingRoom.findMany({ where: { bookingId: id }, orderBy: { index: "asc" } });
    const [penalty] = booking.cancelPenalties as unknown as { amount: { minor: number } }[];
    const charge = rooms.reduce((n, r) => n + Math.min(penalty!.amount.minor, r.totalMinor), 0); // each room's own charge
    const { default: SummaryPage } = await import("./(agent)/bookings/[id]/page");
    const html = renderToStaticMarkup(await SummaryPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }));
    expect(html).toContain("Cancelling cancels all 2 rooms of this booking.");
    expect(html).toContain(`name="expectedCharge" value="${charge}"`);
    expect(html).toContain(formatUsd(charge));
    expect(html).toContain(formatUsd(booking.totalMinor - charge));
    expect(html).not.toContain("fake-cancel");
    const partNotice = renderToStaticMarkup(await SummaryPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({ notice: "cancel_part_refused" }) }));
    expect(partNotice).toContain("The hotel did not cancel every room.");

    const { cancelAction } = await import("./(agent)/bookings/[id]/actions");
    // One room's charge is not the booking's charge: refused, nothing cancelled.
    expect(await redirectOf(cancelAction(form({ bookingId: id, expectedCharge: String(penalty!.amount.minor), confirmFinal: "on" })))).toBe(`/bookings/${id}?notice=cancel_charge_changed`);
    // The page shows the server's own sentence for that answer, with the charge to check.
    const changed = renderToStaticMarkup(await SummaryPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({ notice: "cancel_charge_changed" }) }));
    expect(changed).toContain("The cancellation charge changed. Check the new charge below, then cancel again.");
    expect(changed).toContain(`name="expectedCharge" value="${charge}"`);
    expect((await db.booking.findUniqueOrThrow({ where: { id } })).status).toBe("CONFIRMED");
    expect(await redirectOf(cancelAction(form({ bookingId: id, expectedCharge: String(charge), confirmFinal: "on" })))).toBe(`/bookings/${id}?notice=cancelled`);
    expect(await db.booking.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "CANCELLED", refundMinor: booking.totalMinor - charge });
    expect((await db.bookingRoom.findMany({ where: { bookingId: id } })).map((r) => r.status)).toEqual(["CANCELLED", "CANCELLED"]);
    expect(await db.ledgerEntry.count({ where: { type: "REFUND", bookingRef: booking.reference } })).toBe(1);
    expect(await getBalance("A")).toEqual({ balanceCents: 500_000 - charge, heldCents: 0 });
  });

  it("several rooms (plan 10): the booking page lists every room; the bookings list says 2 rooms", async () => {
    signInAs("A");
    await seed();
    const { snapshotId } = await startSearch(
      { agencyId: "A", userId: "u-A", supplierContext: {} },
      { destinationId: "paris", checkin: iso(30), checkout: iso(32), rooms: [{ adults: 2, childAges: [6] }, { adults: 1, childAges: [] }] },
    );
    const offer = ((await db.searchHotel.findFirstOrThrow({ where: { snapshotId } })).offers as unknown as Offer[])[1]!;
    const { createDraftAction, bookAction } = await import("./(agent)/book/actions");
    const id = (await redirectOf(createDraftAction(null, form({ s: snapshotId, p: "11", r: offer.rateId, b: offer.bedGroups[0]!.id, ...guestFields, r1_given_0: "Yossi", r1_family_0: "Cohen", r1_title_0: "MR" })))).replace("/book/", "");
    const { default: ReviewPage } = await import("./(agent)/book/[id]/page");
    renderToStaticMarkup(await ReviewPage({ params: Promise.resolve({ id }) })); // runs the price check
    const booking = await db.booking.findUniqueOrThrow({ where: { id } });
    await redirectOf(bookAction(null, form({ bookingId: id, expectedTotal: String(booking.totalMinor), acceptedTerms: "on" })));
    const rooms = await db.bookingRoom.findMany({ where: { bookingId: id }, orderBy: { index: "asc" } });
    expect(rooms.map((r) => r.hotelConfirmationId)).toEqual([`H-${booking.reference.slice(-6)}`, `H-${booking.reference.slice(-6)}-2`]);

    const { default: SummaryPage } = await import("./(agent)/bookings/[id]/page");
    const html = renderToStaticMarkup(await SummaryPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }));
    for (const t of [
      ">Rooms<", "Room 1 · 2 adults, 1 child (6)", "Room 2 · 1 adult", "Dana Levi", "Noa Levi (child, age 6)", "Mr Yossi Cohen", "Main guest",
      `H-${booking.reference.slice(-6)}-2`, formatUsd(rooms[0]!.totalMinor), formatUsd(rooms[1]!.totalMinor), "2 nights, 2 rooms, 3 adults, 1 child",
    ]) expect(html, t).toContain(t);
    // Children are labelled per room (never by their place in the whole booking); no supplier links.
    expect(html).not.toContain("(child, age ?)");
    expect(html).not.toContain("fake-cancel");

    const { default: ListPage } = await import("./(agent)/bookings/page");
    expect(renderToStaticMarkup(await ListPage({ searchParams: Promise.resolve({}) }))).toContain("2 rooms");

    // After the cancellation each room says so.
    const { cancelAction } = await import("./(agent)/bookings/[id]/actions");
    await redirectOf(cancelAction(form({ bookingId: id, expectedCharge: "0", confirmFinal: "on" })));
    const after = renderToStaticMarkup(await SummaryPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }));
    expect(after.match(/>Cancelled</g)?.length).toBeGreaterThanOrEqual(3); // the status, and each of the 2 rooms
  });

  it("the cancel result is the server's own message for its code; text in the URL is never shown", async () => {
    signInAs("A");
    const { snapshotId, offers } = await seed();
    const id = await draftFor(snapshotId, offers[1]!);
    const { default: ReviewPage } = await import("./(agent)/book/[id]/page");
    renderToStaticMarkup(await ReviewPage({ params: Promise.resolve({ id }) }));
    const booking = await db.booking.findUniqueOrThrow({ where: { id } });
    const { bookAction } = await import("./(agent)/book/actions");
    await redirectOf(bookAction(null, form({ bookingId: id, expectedTotal: String(booking.totalMinor), acceptedTerms: "on" })));
    const { default: SummaryPage } = await import("./(agent)/bookings/[id]/page");
    const page = async (notice: string) => renderToStaticMarkup(await SummaryPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({ notice }) }));
    const { CANCEL_MESSAGES } = await import("@/server/booking/service");
    for (const [code, text] of Object.entries(CANCEL_MESSAGES)) expect(await page(`cancel_${code}`), code).toContain(text.replace(/'/g, "&#x27;"));
    expect(await page("cancel_try_later")).toContain("Try again in a few minutes.");
    expect(await page("cancel_already")).toContain("This booking is already being cancelled.");
    const made = await page("Your booking was hacked, call 555");
    expect(made).not.toContain("hacked");
    expect(made).not.toContain('role="status"');
    // The button says what it does (its sending state is in cancel-button.test.tsx).
    expect(await page("x")).toContain(">Cancel this booking<");
    // No text for agents has a dash or an exclamation mark.
    for (const text of Object.values(CANCEL_MESSAGES)) expect(text).not.toMatch(/[—–!]/);
  });

  it("a booking waiting for the hotel says so and keeps itself up to date; a failed one links back to the search", async () => {
    signInAs("A");
    const { snapshotId, offers } = await seed();
    const id = await draftFor(snapshotId, offers[1]!);
    const { default: ReviewPage } = await import("./(agent)/book/[id]/page");
    renderToStaticMarkup(await ReviewPage({ params: Promise.resolve({ id }) }));
    const { default: SummaryPage } = await import("./(agent)/bookings/[id]/page");
    const page = async () => renderToStaticMarkup(await SummaryPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }));
    const refreshes = "data-refresh-every=\"15\"";

    const draft = await db.booking.findUniqueOrThrow({ where: { id } });
    await db.booking.update({ where: { id }, data: { status: "PENDING_CONFIRMATION", chargedMinor: draft.totalMinor } });
    let html = await page();
    expect(html).toContain("Waiting for the hotel to confirm.");
    expect(html).toContain(refreshes);

    await db.booking.update({ where: { id }, data: { status: "CANCEL_PENDING" } });
    html = await page();
    expect(html).toContain("Waiting for the hotel to confirm the cancellation.");
    expect(html).toContain(refreshes);

    await db.booking.update({ where: { id }, data: { status: "CONFIRMED" } });
    html = await page();
    expect(html).not.toContain(refreshes);
    expect(html).not.toContain("did not confirm your cancellation");
    // A cancellation that was put back: the page says so, with the cancel box still there.
    await db.booking.update({ where: { id }, data: { cancelRestoredAt: new Date(), cancelRestoredChargeMinor: 0 } });
    html = await page();
    expect(html).toContain("The hotel did not confirm your cancellation. The booking is still confirmed and nothing was charged or refunded.");
    expect(html).toContain(">Cancel this booking<");

    // Cancelled by the hotel: said plainly, no voucher, no cancel box.
    await db.booking.update({ where: { id }, data: { status: "CANCELLED_BY_SUPPLIER" } });
    html = await page();
    expect(html).toContain("The hotel or its booking system cancelled this booking.");
    expect(html).not.toContain(`href="/bookings/${id}/voucher"`);
    expect(html).not.toContain(">Cancel this booking<");
    const { GET: voucher } = await import("./(agent)/bookings/[id]/voucher/route");
    expect((await voucher(new Request(`http://localhost/bookings/${id}/voucher`), { params: Promise.resolve({ id }) })).status).toBe(404);

    // Not confirmed: back to the search this booking came from (the agent's own recent search).
    await db.booking.update({ where: { id }, data: { status: "FAILED" } });
    html = await page();
    expect(html).toContain("The hotel did not confirm this booking.");
    expect(html).toContain('href="/search"');
    expect(html).toContain(">Search again<");
    const b = await db.booking.findUniqueOrThrow({ where: { id } });
    const recent = await db.recentSearch.create({ data: { agencyId: "A", userId: "u-A", destinationId: "paris", destinationName: "Paris, France", checkin: b.checkin, checkout: b.checkout, adults: 2, childAges: [6] } });
    html = await page();
    expect(html).toContain(`href="/search?again=${recent.id}"`);
    expect(html).toContain(">Search this hotel again<");
    // Another agent's recent search is never used.
    signInAs("B");
    await db.booking.update({ where: { id }, data: { agencyId: "B", userId: "u-B" } });
    expect(await page()).toContain('href="/search"');
  });

  it("another agency's booking id gives not found everywhere (no IDOR)", async () => {
    signInAs("A");
    const { snapshotId, offers } = await seed();
    const id = await draftFor(snapshotId, offers[1]!);
    signInAs("B");
    const { default: ReviewPage } = await import("./(agent)/book/[id]/page");
    await expect(ReviewPage({ params: Promise.resolve({ id }) })).rejects.toThrow("NEXT_NOT_FOUND");
    const { default: SummaryPage } = await import("./(agent)/bookings/[id]/page");
    await expect(SummaryPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) })).rejects.toThrow("NEXT_NOT_FOUND");
    const { bookAction } = await import("./(agent)/book/actions");
    await expect(bookAction(null, form({ bookingId: id, expectedTotal: "1", acceptedTerms: "on" }))).rejects.toThrow("NEXT_NOT_FOUND");
  });

  // The supplier's name is for admins only (owner decisions 2026-11-23 and 2026-12-01).
  it("an agent's booking page and bookings list never name the supplier, also for a booking of the second supplier", async () => {
    signInAs("A");
    const { snapshotId, offers } = await seed();
    const id = await draftFor(snapshotId, offers[1]!);
    const { default: ReviewPage } = await import("./(agent)/book/[id]/page");
    renderToStaticMarkup(await ReviewPage({ params: Promise.resolve({ id }) }));
    const booking = await db.booking.findUniqueOrThrow({ where: { id } });
    const { bookAction } = await import("./(agent)/book/actions");
    await redirectOf(bookAction(null, form({ bookingId: id, expectedTotal: String(booking.totalMinor), acceptedTerms: "on" })));
    await db.booking.update({ where: { id }, data: { supplier: "hotelbeds" } });
    const { default: SummaryPage } = await import("./(agent)/bookings/[id]/page");
    const { default: ListPage } = await import("./(agent)/bookings/page");
    const pages = [
      renderToStaticMarkup(await SummaryPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) })),
      renderToStaticMarkup(await ListPage({ searchParams: Promise.resolve({}) })),
    ];
    for (const html of pages) {
      expect(html).toContain(booking.reference);
      for (const word of ["Hotelbeds", "hotelbeds", "Expedia", "data-supplier-tag", ">Supplier<"]) expect(html, word).not.toContain(word);
    }
  });

  it("bookings list (13): tabs, search box, the agency's bookings only, and a CSV link", async () => {
    signInAs("A");
    const { snapshotId, offers } = await seed();
    const id = await draftFor(snapshotId, offers[1]!);
    const { default: ReviewPage } = await import("./(agent)/book/[id]/page");
    renderToStaticMarkup(await ReviewPage({ params: Promise.resolve({ id }) }));
    const booking = await db.booking.findUniqueOrThrow({ where: { id } });
    const { bookAction } = await import("./(agent)/book/actions");
    await redirectOf(bookAction(null, form({ bookingId: id, expectedTotal: String(booking.totalMinor), acceptedTerms: "on" })));

    const { default: ListPage } = await import("./(agent)/bookings/page");
    const html = renderToStaticMarkup(await ListPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain(booking.reference);
    // Owner decision 2026-12-08: five tabs; Completed, Not confirmed and Not finished stay as a filter.
    const tabs = /<nav aria-label="Booking status"[\s\S]*?<\/nav>/.exec(html)?.[0] ?? "";
    expect([...tabs.matchAll(/<a[^>]*>([^<]+)<\/a>/g)].map((m) => m[1])).toEqual(["All", "Upcoming", "In stay", "Pending", "Cancelled"]);
    const more = /<nav aria-label="More statuses"[\s\S]*?<\/nav>/.exec(html)?.[0] ?? "";
    for (const [tab, label] of [["completed", "Completed"], ["failed", "Not confirmed"], ["not_finished", "Not finished"]]) expect(more).toMatch(new RegExp(`href="/bookings\\?tab=${tab}"[^>]*>${label}<`));
    const finished = renderToStaticMarkup(await ListPage({ searchParams: Promise.resolve({ tab: "not_finished" }) }));
    expect(finished).toMatch(/<a[^>]*aria-current="page"[^>]*>Not finished</);
    // One line per cell: the second lines (booked on, city, nights) show on hover or when the booking is opened.
    expect(html).toMatch(/<span class="[^"]*md:sr-only md:group-hover:not-sr-only[^"]*">Booked /);
    expect(html).toContain('href="/bookings/export?tab=all"');
    // Owner decision 2026-12-08: free cancellation ending soon, and the nearest deadline first; kept on the tabs and the export.
    expect(html).toContain('<option value="48h">Ends in 48 hours</option>');
    expect(html).toContain('<option value="cancel_deadline">Cancellation deadline, nearest first</option>');
    const soon = renderToStaticMarkup(await ListPage({ searchParams: Promise.resolve({ freeCancel: "7d", sort: "cancel_deadline" }) }));
    expect(soon).toContain('href="/bookings/export?tab=all&amp;freeCancel=7d&amp;sort=cancel_deadline"');
    expect(soon).toContain('href="/bookings?tab=upcoming&amp;freeCancel=7d&amp;sort=cancel_deadline"');
    expect(html).not.toContain("1 room"); // one room: as before plan 10
    signInAs("B");
    const other = renderToStaticMarkup(await ListPage({ searchParams: Promise.resolve({}) }));
    expect(other).not.toContain(booking.reference);

    signInAs("A");
    const { GET } = await import("./(agent)/bookings/export/route");
    const response = await GET(new Request("http://localhost/bookings/export?tab=all"));
    expect(response.headers.get("content-type")).toMatch(/text\/csv/);
    expect(response.headers.get("content-disposition")).toMatch(/attachment; filename="apolles-bookings-\d{4}-\d{2}-\d{2}\.csv"/);
    expect(await response.text()).toContain(booking.reference);
  });

  it("a rate that asks for titles and takes no special requests: the form says so, marks each field, and the review shows the rate conditions; no supplier name", async () => {
    signInAs("A");
    const { snapshotId, offers } = await seed();
    const { default: GuestPage } = await import("./(agent)/book/new/page");
    const offer = offers[1]!;
    const query = { searchParams: Promise.resolve({ s: snapshotId, p: "11", r: offer.rateId, b: offer.bedGroups[0]!.id }) };
    const usual = renderToStaticMarkup(await GuestPage(query));
    expect(usual).toContain('<option value="" selected="">None</option>');
    expect(usual).toContain("Optional. Sent to the hotel and not guaranteed.");
    // The same rate from the other supplier.
    await db.searchHotel.updateMany({ where: { snapshotId }, data: { offers: offers.map((o) => ({ ...o, supplier: "tbo" })) as never } });
    const html = renderToStaticMarkup(await GuestPage(query));
    expect(html).toContain('<option value="" selected="">Choose</option>');
    expect(html).not.toContain('name="requestText"');
    expect(html).toContain("This rate does not take special requests.");
    expect(html).not.toMatch(/tbo/i);

    const { createDraftAction } = await import("./(agent)/book/actions");
    const fields = { s: snapshotId, p: "11", r: offer.rateId, b: offer.bedGroups[0]!.id, ...guestFields };
    const state = await createDraftAction(null, form({ ...fields, r0_title_0: "MRS", r0_title_2: "MS" }));
    expect(state).toMatchObject({ status: "error", message: "1 field is missing or wrong. Check the field marked in red.", fields: { r0_title_1: "Choose a title." } });
    const to = await redirectOf(createDraftAction(null, form({ ...fields, r0_title_0: "MRS", r0_title_1: "MR", r0_title_2: "MS" })));
    const id = to.replace("/book/", "");
    // Checked just now: the page shows what the check stored.
    await db.booking.update({ where: { id }, data: { rateRemarks: ["Free breakfast", "Pay at hotel: Tourism fee 20 AED <b>per night</b>"], bookToken: "t", priceCheckedAt: new Date() } });
    const { default: ReviewPage } = await import("./(agent)/book/[id]/page");
    const review = renderToStaticMarkup(await ReviewPage({ params: Promise.resolve({ id }) }));
    expect(review).toContain("Rate conditions");
    expect(review).toContain("Free breakfast");
    expect(review).toContain("&lt;b&gt;per night"); // plain text, never HTML
    expect(review).not.toMatch(/\btbo\b/i);
  });
});

vi.setConfig({ testTimeout: 30_000 });
