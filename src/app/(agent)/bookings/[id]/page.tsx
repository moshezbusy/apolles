import type { Metadata } from "next";
import { RateIncludes } from "@/components/RateIncludes";
import Link from "next/link";
import { notFound } from "next/navigation";
import { alertError, alertInfo, alertSuccess, card, link, pageTitle, sectionTitle } from "@/components/ui";
import { formatUsd } from "@/lib/money";
import { supportContact } from "@/server/app-info";
import { requireAgent } from "@/server/auth/guards";
import { bookingQuote } from "@/server/booking/list";
import { freeCancelText } from "@/server/booking/free-cancel";
import { clientOfBooking } from "@/server/clients";
import { quoteCode } from "@/server/quotes/quotes";
import { CANCEL_MESSAGES, cancelQuote, getBooking, getBookingRooms } from "@/server/booking/service";
import { getContent } from "@/server/content/content-cache";
import { recentSearches } from "@/server/search/recent";
import type { CancelPenalty, PriceBreakdown, PropertyContent } from "@/server/supplier/types";
import { type StoredGuest, guestLines, oneRoomConfirmation, roomGuestLines, roomHeading } from "../../_components/guests";
import { CancellationPolicy, Policies, PriceDetails } from "../../_components/hotel-info";
import { shortDate, stayText } from "../../search/parts";
import { SellingPrice } from "../../_components/selling-price";
import { cancelAction, changeRequestAction, emailClientAction, sellingPriceAction } from "./actions";
import { ChangeRequestForm } from "./change-request";
import { CHANGE_REQUEST_MAX_LENGTH, listChangeRequestsForBooking } from "@/server/change-requests";
import { CancelButton } from "./cancel-button";
import { PendingRefresh } from "./pending-refresh";
import { EmailToClient } from "./email-client";
import { clientEmailDefault, lastClientEmail } from "@/server/booking/client-email";
import { BookingStatusPill } from "../status-pill";
import { CopyDetails } from "./copy-details";

export const metadata: Metadata = { title: "Booking | Apolles", robots: { index: false, follow: false } };

type Params = Promise<{ id: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const NOTICES: Record<string, { tone: "ok" | "info" | "error"; text: string }> = {
  cancelled: { tone: "ok", text: "The booking is cancelled. The refund is in your balance." },
  cancel_pending: { tone: "info", text: "The cancellation was sent. We are waiting for the hotel to confirm it; the refund follows." },
  cancel_not_allowed: { tone: "error", text: "This booking cannot be cancelled online right now. Contact Apolles support." },
  cancel_confirm: { tone: "info", text: "Nothing was cancelled. Tick \"I understand\" to confirm the cancellation." },
  // A cancellation that was not done: the server's own sentence for the code it answered with
  // ("cancel_" + code). Only these fixed sentences are ever shown; never text from the URL.
  ...Object.fromEntries(Object.entries(CANCEL_MESSAGES).map(([code, text]) => [`cancel_${code}`, { tone: "error" as const, text }])),
};

// A cancellation put back to confirmed is said on the page for this long.
const RESTORED_SHOWN_MS = 7 * 86_400_000;


// "Nov 23, 2026 at 16:15 (Israel time)": the agent's clock, not UTC (UX review 2026-12-12,
// item 4). The cancellation policy is in hotel time.
const ISRAEL = "Asia/Jerusalem";
const ISRAEL_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: ISRAEL });
const ISRAEL_CLOCK = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: ISRAEL });
function whenIsrael(at: Date): string {
  return `${ISRAEL_DAY.format(at)} at ${ISRAEL_CLOCK.format(at)} (Israel time)`;
}

// "Copy details" (mockup 12): what the client needs, as plain text, without any price.
function copyText(b: { reference: string; hotelName: string; hotelCity: string; roomName: string; checkin: string; checkout: string; specialRequest: string }, lines: { stay: string; guests: string[]; confirmation: string | null; cancellation: string }): string {
  return [
    `Booking ${b.reference}`,
    `${b.hotelName}, ${b.hotelCity}`,
    `Check-in: ${shortDate(b.checkin)}`,
    `Check-out: ${shortDate(b.checkout)}`,
    `Stay: ${lines.stay}`,
    `Room: ${b.roomName}`,
    `Guests: ${lines.guests.join(", ")}`,
    ...(lines.confirmation ? [`Hotel confirmation: ${lines.confirmation}`] : []),
    ...(b.specialRequest ? [`Special requests: ${b.specialRequest} (not guaranteed)`] : []),
    lines.cancellation,
  ].join("\n");
}

// Screen 12: one booking of the agency, with its status, references, stay, price and policy,
// and cancellation (today's charge first). Voucher and invoice PDFs come in plan 4. A booking of
// several rooms (plan 10) has a Rooms card (each room's guests, hotel confirmation and price); a
// one-room booking looks as before.
export default async function BookingPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  const { agencyId, userId } = await requireAgent();
  const { id } = await params;
  const q = await searchParams;
  const b = await getBooking(agencyId, id);
  if (!b || b.status === "DRAFT" || b.status === "EXPIRED") notFound();
  const notice = typeof q.notice === "string" && Object.hasOwn(NOTICES, q.notice) ? NOTICES[q.notice] : undefined;
  const waiting = b.status === "PENDING_CONFIRMATION" || b.status === "CANCEL_PENDING";
  const now = new Date();
  const cancelPutBack = b.status === "CONFIRMED" && b.cancelRestoredAt !== null && now.getTime() - b.cancelRestoredAt.getTime() < RESTORED_SHOWN_MS;
  // Not confirmed: "search again" opens the agent's own recent search of the same dates (the
  // destination, dates and guests filled in), or the empty search when there is none.
  const searchedBefore = b.status === "FAILED" ? (await recentSearches({ agencyId, userId })).find((r) => r.checkin === b.checkin && r.checkout === b.checkout) : undefined;
  const price = b.price as unknown as PriceBreakdown;
  // Plan 10: the charge is every room's own charge, added up (the rooms read without their supplier links).
  const rooms = await getBookingRooms(agencyId, b.id);
  const severalRooms = rooms.length > 1;
  const stay = stayText({ nights: price.nights, rooms: severalRooms ? rooms : [{ adults: b.adults, childAges: b.childAges }] });
  const waitingText = b.status === "CONFIRMED" ? "Shown here once the hotel sends it" : "—";
  const quote = cancelQuote(b, rooms, now);
  const support = supportContact();
  // Where the booking came from and who it is for (links), and when it was last emailed to the client.
  const [fromQuote, client, lastSent, changes] = await Promise.all([
    bookingQuote(agencyId, b.quoteId),
    clientOfBooking(agencyId, b),
    lastClientEmail(agencyId, b.id),
    listChangeRequestsForBooking(agencyId, b.id),
  ]);
  const changeOpen = b.status === "CONFIRMED" || b.status === "PENDING_CONFIRMATION";
  // A cancelled booking has no voucher and no sale to price (UX review 2026-12-12, item 4).
  const cancelled = b.status === "CANCELLED" || b.status === "CANCELLED_BY_SUPPLIER";
  const freeText = b.status === "CONFIRMED" ? freeCancelText(b, now) : null;
  const guestNames = severalRooms ? rooms.flatMap((room) => roomGuestLines(room)) : guestLines(b.guests as StoredGuest[], b.adults, b.childAges);
  const details = copyText(b, {
    stay,
    guests: guestNames,
    confirmation: severalRooms ? rooms.map((room) => room.hotelConfirmationId).filter(Boolean).join(", ") || null : oneRoomConfirmation(b, rooms),
    cancellation: freeText ?? (b.refundable ? "Cancellation charges may apply: see the cancellation policy." : "Non-refundable."),
  });
  // Hotel policies after booking too (EXP), best effort: the booking page works without them.
  let content: PropertyContent | null = null;
  try {
    content = (await getContent([b.propertyId])).get(b.propertyId) ?? null;
  } catch {
    content = null;
  }

  return (
    <main className="mx-auto w-[min(1100px,calc(100%-40px))] py-8">
      <Link href="/bookings" className={link}>
        ← All bookings
      </Link>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <h1 className={pageTitle}>Booking {b.reference}</h1>
        <BookingStatusPill status={b.status} />
      </div>
      <p className="mt-1 text-[13px] text-muted">
        Booked on {whenIsrael(b.createdAt)}
        {cancelled && b.cancelledAt ? ` · Cancelled on ${whenIsrael(b.cancelledAt)}` : null}
        {client ? (
          <>
            {" · Client "}
            <Link href={`/clients?id=${encodeURIComponent(client.id)}`} className={link}>
              {client.firstName} {client.lastName}
            </Link>
          </>
        ) : null}
        {fromQuote ? (
          <>
            {" · From quote "}
            <Link href={`/quotes/${fromQuote.id}`} className={link}>
              {quoteCode(fromQuote.number)}
            </Link>
          </>
        ) : null}
      </p>
      {freeText ? <p className="mt-2 text-sm font-semibold text-[#2f7d4a]">{freeText}. Cancelling before then costs nothing.</p> : null}
      {notice ? (
        <p role="status" className={`${notice.tone === "ok" ? alertSuccess : notice.tone === "info" ? alertInfo : alertError} mt-4`}>
          {notice.text}
        </p>
      ) : null}
      {waiting ? <PendingRefresh /> : null}
      {b.status === "PENDING_CONFIRMATION" ? (
        <p role="status" className={`${alertInfo} mt-4`}>
          Waiting for the hotel to confirm. {formatUsd(b.chargedMinor ?? b.totalMinor + b.serviceChargeMinor)} is on hold from your balance until then. This page shows the result as soon as it arrives.
        </p>
      ) : null}
      {b.status === "CANCEL_PENDING" ? (
        <p role="status" className={`${alertInfo} mt-4`}>
          Waiting for the hotel to confirm the cancellation. The refund is added to your balance once it does. This page shows the result as soon as it arrives.
        </p>
      ) : null}
      {cancelPutBack ? (
        <p role="status" className={`${alertError} mt-4`}>
          The hotel did not confirm your cancellation. The booking is still confirmed and nothing was charged or refunded. Cancel it again below, or contact Apolles support.
        </p>
      ) : null}
      {b.status === "CANCELLED_BY_SUPPLIER" ? (
        <p role="status" className={`${alertError} mt-4`}>
          The hotel or its booking system cancelled this booking. Nothing was refunded automatically: Apolles support checks the cancellation and records the refund in your balance. Contact Apolles support with any question.
        </p>
      ) : null}
      {b.status === "FAILED" ? (
        <p role="status" className={`${alertError} mt-4`}>
          The hotel did not confirm this booking. Nothing was charged: the money is back in your balance.{" "}
          <Link href={searchedBefore ? `/search?again=${searchedBefore.id}` : "/search"} className={link}>
            {searchedBefore ? "Search this hotel again" : "Search again"}
          </Link>
        </p>
      ) : null}

      <div className="mt-5 grid gap-5 lg:grid-cols-[1fr_340px]">
        <div className="flex flex-col gap-5">
          <section aria-labelledby="refs-title" className={`${card} bg-white p-5`}>
            <h2 id="refs-title" className={sectionTitle}>
              {b.hotelName}
            </h2>
            <p className="text-[13px] text-muted">{b.hotelCity}</p>
            <dl className="mt-3 grid gap-3 text-[13.5px] sm:grid-cols-2">
              <div>
                <dt className="font-semibold text-ink">Apolles reference</dt>
                <dd className="font-mono">{b.reference}</dd>
              </div>
              {severalRooms ? null : (
                <div>
                  <dt className="font-semibold text-ink">Hotel confirmation</dt>
                  <dd className="font-mono">{oneRoomConfirmation(b, rooms) ?? waitingText}</dd>
                </div>
              )}
              <div>
                <dt className="font-semibold text-ink">Room</dt>
                <dd>
                  {b.roomName}
                  <RateIncludes amenities={b.amenities} className="text-xs text-muted" />
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-ink">Bed type</dt>
                <dd>
                  {b.bedDescription} <span className="block text-xs text-muted">Bed type is a request and not guaranteed.</span>
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-ink">Dates</dt>
                <dd>
                  {shortDate(b.checkin)} to {shortDate(b.checkout)} · {stay}
                </dd>
              </div>
              {severalRooms ? null : (
                <div>
                  <dt className="font-semibold text-ink">Guests</dt>
                  <dd>
                    <ul>
                      {guestLines(b.guests as StoredGuest[], b.adults, b.childAges).map((g) => (
                        <li key={g}>{g}</li>
                      ))}
                    </ul>
                  </dd>
                </div>
              )}
              {b.specialRequest ? (
                <div className="sm:col-span-2">
                  <dt className="font-semibold text-ink">Special requests</dt>
                  <dd>
                    {b.specialRequest} <span className="block text-xs text-muted">Sent to the hotel. Requests are not guaranteed.</span>
                  </dd>
                </div>
              ) : null}
              <div>
                <dt className="font-semibold text-ink">Lead guest contact</dt>
                <dd>
                  {b.leadEmail} · {b.leadPhone}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-ink">Voucher</dt>
                <dd>
                  {b.status === "CONFIRMED" ? (
                    <>
                      <a href={`/bookings/${b.id}/voucher`} className={link}>
                        Download voucher (PDF)
                      </a>
                      <EmailToClient
                        action={emailClientAction}
                        bookingId={b.id}
                        defaultEmail={await clientEmailDefault(agencyId, b.id)}
                        lastSent={lastSent ? `Last sent on ${whenIsrael(lastSent.at)}${lastSent.to ? ` to ${lastSent.to}` : ""}` : null}
                      />
                    </>
                  ) : (
                    <span className="text-muted">{cancelled ? "Not issued: the booking was cancelled" : "Available once the booking is confirmed"}</span>
                  )}
                </dd>
              </div>
              {b.status === "CONFIRMED" ? (
                <div>
                  <dt className="font-semibold text-ink">Details for the client</dt>
                  <dd>
                    <CopyDetails text={details} />
                  </dd>
                </div>
              ) : null}
              {b.chargedMinor !== null && ["CONFIRMED", "CANCEL_PENDING", "CANCELLED", "CANCELLED_BY_SUPPLIER"].includes(b.status) ? (
                <div>
                  <dt className="font-semibold text-ink">Statement</dt>
                  <dd>
                    <a href={`/bookings/${b.id}/statement`} className={link}>
                      Download statement (PDF)
                    </a>
                    <span className="block text-xs text-muted">What was paid from your balance. Not a tax invoice; for you, not the client.</span>
                  </dd>
                </div>
              ) : null}
            </dl>
          </section>
          {severalRooms ? (
            <section aria-labelledby="rooms-title" className={`${card} bg-white p-5`}>
              <h2 id="rooms-title" className={sectionTitle}>
                Rooms
              </h2>
              <ol className="mt-3 grid gap-3 text-[13.5px]">
                {rooms.map((room) => (
                  <li key={room.index} className="rounded-lg border border-line p-3">
                    <p className="flex flex-wrap justify-between gap-3 font-semibold text-ink">
                      <span>
                        {roomHeading(room.index, room)}
                        {room.status === "CANCELLED" ? <span className="ml-2 rounded-full bg-[#f2f4fa] px-2 py-0.5 text-xs font-bold text-[#5a5f6c]">Cancelled</span> : null}
                      </span>
                      <span className="tabular-nums">{formatUsd(room.totalMinor)}</span>
                    </p>
                    <ul className="mt-1">
                      {roomGuestLines(room).map((g, i) => (
                        <li key={i}>{g}</li>
                      ))}
                    </ul>
                    <dl className="mt-2 grid gap-2 sm:grid-cols-2">
                      <div>
                        <dt className="font-semibold text-ink">Main guest</dt>
                        <dd>
                          {room.givenName} {room.familyName}
                        </dd>
                      </div>
                      <div>
                        <dt className="font-semibold text-ink">Hotel confirmation</dt>
                        <dd className="font-mono">{room.hotelConfirmationId ?? waitingText}</dd>
                      </div>
                    </dl>
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
          <section aria-labelledby="policy-title" className={`${card} bg-white p-5`}>
            <h2 id="policy-title" className={sectionTitle}>
              Cancellation policy
            </h2>
            <div className="mt-2">
              <CancellationPolicy refundable={b.refundable} penalties={b.cancelPenalties as unknown as CancelPenalty[]} nonrefundableDateRanges={b.nonrefundableDateRanges as unknown as { start: string; end: string }[]} serviceCharge={{ minor: b.serviceChargeMinor, currency: b.currency }} />
            </div>
          </section>
          {content ? <Policies content={content} /> : null}
        </div>

        <aside className="flex flex-col gap-5">
          <section aria-labelledby="paid-title" className={`${card} bg-white p-5`}>
            <h2 id="paid-title" className={sectionTitle}>
              Price
            </h2>
            <div className="mt-2">
              <PriceDetails price={price} stay={stay} serviceChargeMinor={b.serviceChargeMinor} />
            </div>
            {b.chargedMinor !== null && b.status !== "FAILED" ? (
              <p className="mt-3 border-t border-line pt-3 text-[13px] text-[#3a3e48]">
                Payment · Paid from balance{" "}
                {b.status === "PENDING_CONFIRMATION" ? "(held until the hotel confirms)" : b.confirmedAt ? `· Deducted on ${ISRAEL_DAY.format(b.confirmedAt)}` : ""}
              </p>
            ) : null}
            {b.status === "CANCELLED" && b.refundMinor !== null ? (
              <dl className="mt-3 grid grid-cols-[1fr_auto] gap-y-1.5 border-t border-line pt-3 text-[13px]">
                <dt className="text-muted">Paid from balance</dt>
                <dd className="text-right tabular-nums">{formatUsd((b.cancelChargeMinor ?? 0) + b.refundMinor)}</dd>
                <dt className="text-muted">Cancellation charge</dt>
                <dd className="text-right tabular-nums">{formatUsd(b.cancelChargeMinor ?? 0)}</dd>
                <dt className="font-semibold text-ink">Returned to balance</dt>
                <dd className="text-right font-bold tabular-nums text-ok">{formatUsd(b.refundMinor)}</dd>
              </dl>
            ) : null}
            {b.status !== "FAILED" && !cancelled ? (
              <div className="mt-4 border-t border-line pt-4">
                <SellingPrice
                  action={sellingPriceAction}
                  bookingId={b.id}
                  netMinor={b.chargedMinor ?? b.totalMinor + b.serviceChargeMinor}
                  saved={b.sellMarkupType && b.sellMarkupValue !== null ? { markupType: b.sellMarkupType, markupValue: b.sellMarkupValue } : null}
                  title="Your selling price"
                />
              </div>
            ) : null}
          </section>

          {changeOpen || changes.length > 0 ? (
            <section aria-labelledby="change-title" className={`${card} bg-white p-5`}>
              <h2 id="change-title" className={sectionTitle}>
                Request a change
              </h2>
              {changes.length > 0 ? (
                <ul className="mt-2 flex flex-col gap-2 text-[13px]">
                  {changes.map((c) => (
                    <li key={c.id} className="rounded-[10px] border border-line p-3">
                      <p className="flex flex-wrap justify-between gap-2 text-xs text-muted">
                        <span>Sent on {whenIsrael(c.createdAt)}</span>
                        <strong className={c.status === "DONE" ? "text-brand" : "text-[#6f5a20]"}>{c.status === "DONE" ? "Handled" : "Open"}</strong>
                      </p>
                      <p className="mt-1 whitespace-pre-line text-ink">{c.text}</p>
                      {c.status === "DONE" && c.adminNote ? <p className="mt-1 whitespace-pre-line text-[#3a3e48]">Apolles: {c.adminNote}</p> : null}
                    </li>
                  ))}
                </ul>
              ) : null}
              {changeOpen ? <ChangeRequestForm action={changeRequestAction} bookingId={b.id} maxLength={CHANGE_REQUEST_MAX_LENGTH} /> : null}
            </section>
          ) : null}

          {b.status === "CONFIRMED" ? (
            <section aria-labelledby="cancel-title" className={`${card} bg-white p-5`}>
              <h2 id="cancel-title" className={sectionTitle}>
                Cancel booking
              </h2>
              {quote.allowed ? (
                <form action={cancelAction} className="mt-2 flex flex-col gap-3 text-[13px]">
                  <dl className="grid grid-cols-[1fr_auto] gap-y-1.5 rounded-[12px] bg-[#f7f9ff] p-3">
                    <dt className="text-muted">Paid</dt>
                    <dd className="text-right font-semibold tabular-nums">{formatUsd(quote.chargeMinor + quote.refundMinor)}</dd>
                    <dt className="text-muted">Charge if you cancel now</dt>
                    <dd className="text-right font-semibold tabular-nums text-[#9b3b2e]">{formatUsd(quote.chargeMinor)}</dd>
                    <dt className="text-muted">Returned to your balance</dt>
                    <dd className="text-right font-bold tabular-nums text-brand">{formatUsd(quote.refundMinor)}</dd>
                  </dl>
                  {rooms.length > 1 ? <p className="text-muted">{`Cancelling cancels all ${rooms.length} rooms of this booking.`}</p> : null}
                  <p className="text-muted">The refund is added once the hotel confirms the cancellation.</p>
                  <input type="hidden" name="bookingId" value={b.id} />
                  <input type="hidden" name="expectedCharge" value={quote.chargeMinor} />
                  <label className="flex items-start gap-2">
                    <input type="checkbox" name="confirmFinal" required className="mt-0.5 h-4 w-4 accent-[#9b3b2e]" />
                    <span>I understand that cancelling is final and cannot be undone.</span>
                  </label>
                  <CancelButton />
                  <p className="text-xs text-muted">Changed your mind? Do nothing: the booking stays as it is.</p>
                </form>
              ) : (
                <p className="mt-2 text-[13px] text-muted">{quote.reason}</p>
              )}
            </section>
          ) : null}
          {/* Only when there is a way to reach support (UX review 2026-12-12, item 4). */}
          {support.email || support.phone ? (
            <p className="text-xs text-muted">
              Apolles support: {[support.email, support.phone].filter(Boolean).join(" · ")}
            </p>
          ) : null}
        </aside>
      </div>
    </main>
  );
}
