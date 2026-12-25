import { btnSecondary, inputUnsized, label, pillAmber, pillGreen, pillRed } from "@/components/ui";
import { formatMinor } from "@/lib/supplier-money";
import type { AdminHotelRate, AdminSearchHotelRow, RoomComparison } from "@/server/admin/own-search";
import { serviceChargeMinor, type ServiceChargeRule } from "@/server/service-charge";
import type { HotelCard } from "@/server/search/search";
import type { SupplierId } from "@/server/supplier/types";

// What only the admin sees under the agents' own card and rooms table (owner request 2026-12-25,
// docs/plans/2026-12-25-admin-search-agent-look.md). Server-rendered on admin pages only; the
// pages, which check the admin session, pass the suppliers' names in (`names`).

export type SupplierNames = Partial<Record<SupplierId, string>>;

const strip = "rounded-xl border border-dashed border-(--color-line-strong) bg-(--color-line-soft)/40 px-3 py-2 text-xs text-muted";

// Under a hotel card: each supplier's cheapest price and how many rates it offered, and who wins.
export function AdminHotelStrip({ hotel, suppliers, names }: { hotel: AdminSearchHotelRow; suppliers: SupplierId[]; names: SupplierNames }) {
  return (
    <div data-admin-strip className={`${strip} -mt-1 flex flex-wrap items-center gap-x-5 gap-y-1`}>
      <span className="font-bold uppercase tracking-[0.08em]">Admin</span>
      {suppliers.map((supplier) => {
        const from = hotel.cheapest[supplier];
        const n = hotel.rates[supplier] ?? 0;
        return (
          <span key={supplier} className="tabular-nums">
            <span className="font-semibold text-ink">{(names[supplier] ?? supplier)}</span> {from ? `from ${formatMinor(from.minor, from.currency)} · ${n} ${n === 1 ? "rate" : "rates"}` : "no rates"}
          </span>
        );
      })}
      {hotel.agentSees ? (
        <span className={pillGreen}>Agents see {(names[hotel.agentSees.supplier] ?? hotel.agentSees.supplier)}</span>
      ) : (
        <span className={pillRed}>Agents see no rate of this hotel</span>
      )}
    </div>
  );
}

function verdict(rate: AdminHotelRate, room: RoomComparison | undefined, names: SupplierNames): { pill: string; text: string } {
  if (!room) return { pill: pillAmber, text: "Not compared" };
  if (room.only) return rate.kept ? { pill: pillAmber, text: `Only ${(names[rate.supplier] ?? rate.supplier)}` } : { pill: pillRed, text: "Not shown to agents" };
  if (room.winner === rate.supplier && rate.kept) return { pill: pillGreen, text: "Wins" };
  if (room.winner === rate.supplier) return { pill: pillRed, text: `A cheaper ${names[rate.supplier] ?? rate.supplier} rate wins` };
  if (room.winner) return { pill: pillRed, text: `Loses to ${(names[room.winner] ?? room.winner)}` };
  return { pill: pillRed, text: "Not shown to agents" };
}

// Under one rate: whose rate it is and whether it wins, the same room at every supplier, what the
// agent pays (net + Apolles service charge of the chosen rule), and the supplier's own codes.
export function AdminRateStrip({ rate, room, suppliers, names, rule }: { rate: AdminHotelRate; room: RoomComparison | undefined; suppliers: SupplierId[]; names: SupplierNames; rule: ServiceChargeRule }) {
  const charge = serviceChargeMinor(rule, rate.totalMinor, 1);
  const v = verdict(rate, room, names);
  const offer = rate.offer;
  return (
    <div data-admin-strip className={`${strip} grid gap-1.5`}>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-bold uppercase tracking-[0.08em]">Admin</span>
        <span className="font-semibold text-ink">{(names[rate.supplier] ?? rate.supplier)}</span>
        <span className={v.pill}>{v.text}</span>
        <span className="tabular-nums">
          Net {formatMinor(rate.totalMinor, rate.currency)} + Apolles {formatMinor(charge, rate.currency)} = <strong className="text-ink">agent pays {formatMinor(rate.totalMinor + charge, rate.currency)}</strong>
        </span>
      </p>
      {room ? (
        <p data-admin-compare className="flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
          <span>Same room:</span>
          {suppliers.map((supplier) => {
            const c = room.cells[supplier];
            return (
              <span key={supplier} className={room.winner === supplier ? "font-bold text-ink" : room.winner && c ? "line-through" : ""}>
                {(names[supplier] ?? supplier)} {c ? formatMinor(c.minor, c.currency) : "—"}
                {c && c.rates > 1 ? ` (+${c.rates - 1} more)` : ""}
              </span>
            );
          })}
        </p>
      ) : null}
      {offer ? (
        <p data-admin-codes className="break-all font-mono text-[11px]">
          room {offer.roomId} · rate {offer.rateId}
          {offer.bedGroups.length ? ` · beds ${offer.bedGroups.map((b) => b.id).join(", ")}` : ""}
        </p>
      ) : null}
    </div>
  );
}

// Which Apolles service charge the prices on the page include: a plain GET form (no script), so
// the choice is in the address and kept when the admin goes to a hotel and back.
export function ChargePicker({ choices, current, keep }: { choices: { id: string; label: string }[]; current: string; keep?: Record<string, string> }) {
  return (
    <form method="get" className="flex flex-wrap items-end gap-2 text-[13px]">
      {Object.entries(keep ?? {}).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <label className={`${label} text-muted`}>
        Agent price with the Apolles service charge of
        <select name="agency" defaultValue={current} className={inputUnsized}>
          {choices.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" className={btnSecondary}>
        Show
      </button>
    </form>
  );
}

// An admin search's hotel as the agents' result card shows it: the price an agent would pay for
// the rate agents see (or, when they see none, the cheapest of any supplier), with the chosen rule.
// null when no rate of the hotel could be read (a damaged row): no made-up price.
export function adminHotelCard(hotel: AdminSearchHotelRow, rule: ServiceChargeRule): HotelCard | null {
  const all = Object.values(hotel.cheapest).filter((c): c is { minor: number; currency: string } => !!c);
  const base = hotel.agentSees ?? all.sort((a, b) => a.minor - b.minor)[0];
  if (!base) return null;
  const charge = serviceChargeMinor(rule, base.minor, 1);
  return {
    propertyId: hotel.propertyId,
    name: hotel.name,
    city: hotel.city,
    starRating: hotel.starRating,
    minTotal: { minor: base.minor + charge, currency: base.currency },
    serviceChargeMinor: charge,
    refundableAvailable: hotel.freeCancelAvailable,
    feesAtProperty: hotel.feesAtProperty,
    heroImage: hotel.heroImage,
    best: hotel.best,
  };
}
