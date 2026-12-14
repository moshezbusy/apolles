import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { boardLabel } from "@/app/(agent)/_components/rate-text";
import { alertError, cell, link, pageTitle, pillAmber, pillGreen, table, tableWrap, tbody, td, th, thead, tr } from "@/components/ui";
import { formatMinor } from "@/lib/supplier-money";
import { getAdminSearch, getAdminSearchHotel } from "@/server/admin/own-search";
import { requireAdmin } from "@/server/auth/guards";
import { supplierLabel } from "@/server/supplier/label";
import { MAIN_FAILED, mainFailed } from "../../../parts";

export const metadata: Metadata = { title: "Hotel prices · Admin · Apolles", robots: { index: false, follow: false } };

type Params = Promise<{ id: string; propertyId: string }>;

// One hotel of an admin search (owner decision 2026-12-14): one row per room (room type, board,
// free cancellation or not: the merge's own grouping), each supplier's price side by side, also
// the ones the merge drops, and which one an agent sees. Nothing here can be booked.
export default async function AdminSearchHotelPage({ params }: { params: Params }) {
  await requireAdmin();
  const { id, propertyId } = await params;
  const [search, found] = await Promise.all([getAdminSearch(id), getAdminSearchHotel(id, propertyId)]);
  if (!search || !found) notFound();
  const suppliers = search.suppliers.map((s) => s.supplier);
  const s = search.query;
  return (
    <main className="mx-auto w-[min(1260px,calc(100%-40px))] flex-1 py-8">
      <Link href={`/admin/search/${encodeURIComponent(search.id)}`} className={link}>
        ← {s.place}
      </Link>
      <h1 className={`${pageTitle} mt-2`}>{found.hotel.name}</h1>
      <p className="mt-1 text-sm text-muted">
        {found.hotel.city} · {s.checkin} → {s.checkout} · {s.adults} adults{s.childAges.length ? `, children aged ${s.childAges.join(", ")}` : ""} · total for the stay, taxes included
      </p>
      {mainFailed(search.suppliers) ? <p className={`${alertError} mt-4`}>{MAIN_FAILED}</p> : null}
      <div className={`${tableWrap} mt-5`}>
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
    </main>
  );
}
