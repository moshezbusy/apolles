import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { boardLabel } from "@/app/(agent)/_components/rate-text";
import { HotelPhoto, Stars, shortDate, stayText } from "@/app/(agent)/search/parts";
import { RoomsTable, groupByRoomType } from "@/app/(agent)/search/rooms-table";
import { nightsBetween } from "@/components/date-picker/calendar";
import { alertError, alertInfo, cell, link, pillAmber, pillGreen, sectionTitle, table, tableWrap, tbody, td, th, thead, tr } from "@/components/ui";
import { formatMinor } from "@/lib/supplier-money";
import { getAdminSearch, getAdminSearchHotel, type AdminHotelRate } from "@/server/admin/own-search";
import { requireAdmin } from "@/server/auth/guards";
import { serviceChargeMinor, serviceChargeSettings } from "@/server/service-charge";
import { supplierLabel } from "@/server/supplier/label";
import type { Offer } from "@/server/supplier/types";
import { AdminRateStrip, ChargePicker } from "../../../admin-strip";
import { MAIN_FAILED, chargeChoices, mainFailed, pickCharge } from "../../../parts";

export const metadata: Metadata = { title: "Hotel prices · Admin · Apolles", robots: { index: false, follow: false } };

type Params = Promise<{ id: string; propertyId: string }>;
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

// One hotel of an admin search (owner decision 2026-12-14; looks like the agents' hotel page since
// 2026-12-25): the agents' header and rooms table with the rates agents see, and under each rate
// what only an admin sees (whose rate, the same room at each supplier, net + Apolles service charge
// = agent pays, the supplier's codes); then the rates agents do not see; then every supplier's
// price side by side. Nothing here can be booked: there is no button and no token.
export default async function AdminSearchHotelPage({ params, searchParams }: { params: Params; searchParams: SearchParams }) {
  await requireAdmin();
  const { id, propertyId } = await params;
  const q = await searchParams;
  const [search, found, settings] = await Promise.all([getAdminSearch(id), getAdminSearchHotel(id, propertyId), serviceChargeSettings()]);
  if (!search || !found) notFound();
  const choices = chargeChoices(settings);
  const charge = pickCharge(choices, q.agency);
  const suppliers = search.suppliers.map((s) => s.supplier);
  const names = Object.fromEntries(suppliers.map((supplier) => [supplier, supplierLabel(supplier)]));
  const s = search.query;
  const stay = stayText({ nights: nightsBetween(s.checkin, s.checkout) ?? 1, rooms: [{ adults: s.adults, childAges: s.childAges }] });
  const now = search.createdAt; // cancellation terms as on the day of the search, as agents saw them
  const rooms = new Map(found.rooms.map((r) => [r.key, r]));

  // The rates with their full detail, by the offer object the rooms table hands back.
  const byOffer = new Map<Offer, AdminHotelRate>();
  for (const rate of found.rates) if (rate.offer) byOffer.set(rate.offer, rate);
  const shown = found.rates.filter((r) => r.kept && r.offer).map((r) => r.offer!);
  const hidden = found.rates.filter((r) => !r.kept && r.offer).map((r) => r.offer!);
  const older = found.rates.length > 0 && byOffer.size === 0; // stored before rates kept their detail
  const chargeOf = (offer: Offer) => serviceChargeMinor(charge.rule, offer.price.total.minor, 1);
  const below = (offer: Offer) => {
    const rate = byOffer.get(offer);
    return rate ? <AdminRateStrip rate={rate} room={rooms.get(rate.key)} suppliers={suppliers} names={names} rule={charge.rule} /> : null;
  };
  const back = `/admin/search/${encodeURIComponent(search.id)}${charge.id === "default" ? "" : `?agency=${encodeURIComponent(charge.id)}`}`;
  const h = found.hotel;

  return (
    <main className="mx-auto flex w-[min(1260px,calc(100%-40px))] flex-1 flex-col gap-6 py-8">
      <Link href={back} className={link}>
        ← {s.place}
      </Link>

      <header className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <HotelPhoto url={h.heroImage?.url} alt={h.name} className="h-28 w-full rounded-[14px] sm:w-44" />
        <div>
          <h1 className="flex flex-wrap items-center gap-3 text-[34px] font-semibold leading-tight text-ink">
            {h.name} <Stars rating={h.starRating} />
          </h1>
          <p className="text-[13px] text-muted">{h.address ?? h.city}</p>
          <p className="mt-1 text-[13px] text-muted">
            {shortDate(s.checkin)} to {shortDate(s.checkout)} · {stay}
          </p>
        </div>
      </header>

      {mainFailed(search.suppliers) ? <p className={alertError}>{MAIN_FAILED}</p> : null}
      <ChargePicker choices={choices} current={charge.id} />

      {older ? (
        <p className={alertInfo}>This search was saved before full rate details were kept: only the side-by-side prices below are shown.</p>
      ) : (
        <>
          <section aria-labelledby="rooms-title">
            <h2 id="rooms-title" className={sectionTitle}>
              Room options agents see <span className="text-sm font-normal text-muted">{shown.length} {shown.length === 1 ? "rate" : "rates"}</span>
            </h2>
            {shown.length > 0 ? (
              <RoomsTable groups={groupByRoomType(shown)} stay={stay} now={now} serviceChargeOf={chargeOf} renderBelow={below} />
            ) : (
              <p className="mt-3 text-sm text-muted">Agents see no rate of this hotel.</p>
            )}
          </section>
          {hidden.length > 0 ? (
            <section aria-labelledby="hidden-title">
              <h2 id="hidden-title" className={sectionTitle}>
                Not shown to agents <span className="text-sm font-normal text-muted">{hidden.length} {hidden.length === 1 ? "rate" : "rates"} the merge drops</span>
              </h2>
              <RoomsTable groups={groupByRoomType(hidden)} stay={stay} now={now} serviceChargeOf={chargeOf} renderBelow={below} />
            </section>
          ) : null}
        </>
      )}

      <section aria-labelledby="compare-title">
        <h2 id="compare-title" className={sectionTitle}>
          Every supplier side by side <span className="text-sm font-normal text-muted">net, total for the stay, taxes included</span>
        </h2>
        <div className={`${tableWrap} mt-3`}>
          <table className={table}>
            <thead className={thead}>
              <tr>
                <th className={th}>Room</th>
                {suppliers.map((supplier) => (
                  <th key={supplier} className={`${th} text-right`}>
                    {supplierLabel(supplier)}
                  </th>
                ))}
                <th className={th}>Agents see</th>
              </tr>
            </thead>
            <tbody className={tbody}>
              {found.rooms.map((room) => (
                <tr key={room.key} className={tr}>
                  <td data-label="Room" className={`${cell} max-md:col-span-2`}>
                    <span className="font-semibold text-ink">{room.roomName}</span>
                    <span className="block text-xs text-muted">
                      {boardLabel(room.amenities)} · {room.freeCancel ? "Free cancellation" : "Non-refundable"}
                    </span>
                  </td>
                  {suppliers.map((supplier) => {
                    const c = room.cells[supplier];
                    return (
                      <td key={supplier} data-label={supplierLabel(supplier)} className={`${td} text-right tabular-nums`}>
                        {c ? (
                          <>
                            <span className={room.winner === supplier ? "font-bold" : room.winner ? "text-muted line-through" : ""}>{formatMinor(c.minor, c.currency)}</span>
                            {c.rates > 1 ? <span className="block text-xs text-muted">+ {c.rates - 1} more rates</span> : null}
                          </>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </td>
                    );
                  })}
                  <td data-label="Agents see" className={td}>
                    {room.winner ? (
                      <span className={pillGreen}>{supplierLabel(room.winner)} wins</span>
                    ) : room.only && room.cells[room.only]?.kept ? (
                      <span className={pillAmber}>Only {supplierLabel(room.only)}</span>
                    ) : (
                      <span className="text-muted">Not shown</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
