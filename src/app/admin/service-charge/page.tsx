import type { Metadata } from "next";
import Link from "next/link";
import { card, emptyState, link, pageTitle, sectionTitle, table, tableWrap, tbody, td, th, thead, tr } from "@/components/ui";
import { requireAdmin } from "@/server/auth/guards";
import { ruleLabel, serviceChargeSettings } from "@/server/service-charge";
import { setDefaultServiceChargeAction } from "./actions";
import { APPROVAL_WARNING, ruleFormValue } from "./parts";
import { ServiceChargeForm } from "./service-charge-form";

export const metadata: Metadata = { title: "Service charge · Apolles", robots: { index: false, follow: false } };

// Apolles' service charge (owner decision 2026-12-25): the default every agency pays on top of
// the supplier's price, and the agencies with a rule of their own (set on each agency's page).
export default async function ServiceChargePage() {
  await requireAdmin();
  const settings = await serviceChargeSettings();
  return (
    <main className="flex-1">
      <div className="mx-auto flex w-[min(1260px,calc(100%-40px))] flex-col gap-6 pb-16 pt-8">
        <div>
          <h1 className={pageTitle}>Apolles service charge</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted">
            Apolles&apos; profit, added on top of the supplier&apos;s price. The agency pays it and sees it as its own line. The supplier&apos;s price itself never changes. A change applies to
            new searches and price checks; bookings already made keep their charge.
          </p>
        </div>

        <section aria-label="Default" className={`${card} flex flex-col gap-3 p-6`}>
          <h2 className={sectionTitle}>Default for every agency: {ruleLabel(settings.default)}</h2>
          <ServiceChargeForm action={setDefaultServiceChargeAction} type={settings.default.type} value={ruleFormValue(settings.default)} warning={APPROVAL_WARNING} />
        </section>

        <section aria-label="Agencies with their own charge" className="flex flex-col gap-3">
          <h2 className={sectionTitle}>Agencies with their own charge</h2>
          <p className="text-sm text-muted">Set an agency&apos;s own charge on its page (Agencies → the agency).</p>
          {settings.agencies.length === 0 ? (
            <p className={emptyState}>None. Every agency pays the default.</p>
          ) : (
            <div className={tableWrap}>
              <table className={table}>
                <thead className={thead}>
                  <tr>
                    <th className={th}>Agency</th>
                    <th className={th}>Charge</th>
                  </tr>
                </thead>
                <tbody className={tbody}>
                  {settings.agencies.map((a) => (
                    <tr key={a.agencyId} className={tr}>
                      <td data-label="Agency" className={td}>
                        <Link href={`/admin/agencies/${encodeURIComponent(a.agencyId)}/wallet`} className={link}>
                          {a.name}
                        </Link>
                      </td>
                      <td data-label="Charge" className={`${td} tabular-nums`}>
                        {ruleLabel(a.rule)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
