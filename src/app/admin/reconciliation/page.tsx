import type { Metadata } from "next";
import Link from "next/link";
import { alertInfo, btnPrimary, btnSecondary, card, cell, emptyState, input, label, pageTitle, pillAmber, pillGreen, pillRed, sectionTitle, table, tableWrap, tbody, td, th, thead, tr } from "@/components/ui";
import { formatUsd } from "@/lib/money";
import { RESULT_LABEL, SUPPLIERS, SUPPLIER_NAMES, isMonth, isStatementSupplier, previousMonth, reconciliationReport, type ReconciliationResult } from "@/server/admin/reconciliation";
import { requireAdmin } from "@/server/auth/guards";
import { UploadForm } from "./upload-form";

export const metadata: Metadata = { title: "Reconciliation · Admin · Apolles", robots: { index: false, follow: false } };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function one(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

const PILL: Record<ReconciliationResult, string> = { match: pillGreen, expense: pillRed, billed_less: pillAmber, not_on_file: pillAmber };

// Admin: the monthly reconciliation (spec 7a; owner decision 2026-12-14). What each agency paid
// for a booking (our charges minus refunds) against what the supplier billed (the uploaded file),
// the month's own money on each side, the difference to the end of the month, and how much it
// moved in the month. A rise is an Apolles expense of that month (spec 0.6), counted once.
export default async function ReconciliationPage({ searchParams }: { searchParams: SearchParams }) {
  await requireAdmin();
  const q = await searchParams;
  const monthParam = one(q.month);
  const supplierParam = one(q.supplier);
  const month = isMonth(monthParam) ? monthParam : previousMonth();
  const supplier = isStatementSupplier(supplierParam) ? supplierParam : "expedia";
  const report = await reconciliationReport(month, supplier);
  const name = SUPPLIER_NAMES[supplier];
  const suppliers = SUPPLIERS.map((value) => ({ value, name: SUPPLIER_NAMES[value] }));
  const exportQuery = new URLSearchParams([
    ["month", month],
    ["supplier", supplier],
  ]).toString();
  const exportHref = `/admin/reconciliation/export?${exportQuery}`;
  const t = report.totals;
  return (
    <main className="mx-auto w-[min(1260px,calc(100%-40px))] flex-1 py-8">
      <h1 className={pageTitle}>Reconciliation</h1>
      <p className="mt-1 text-sm text-muted">What agencies paid and what the supplier billed this month, for each booking. The difference counts everything up to the end of the month; when it rises in a month, that rise is an Apolles expense of the month.</p>

      <form method="get" action="/admin/reconciliation" className="mt-4 flex flex-wrap items-end gap-3">
        <label className={label}>
          Month
          <input type="month" name="month" defaultValue={month} className={input} />
        </label>
        <label className={label}>
          Supplier
          <select name="supplier" defaultValue={supplier} className={input}>
            {suppliers.map((s) => (
              <option key={s.value} value={s.value}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className={btnPrimary}>
          Show report
        </button>
        <a href={exportHref} className={btnSecondary}>
          Download CSV
        </a>
      </form>

      <section aria-labelledby="file-title" className={`${card} mt-5 p-5`}>
        <h2 id="file-title" className={sectionTitle}>
          Supplier&apos;s file
        </h2>
        <p className="mb-3 mt-1 text-sm text-muted">
          {report.statement
            ? `${report.statement.fileName}: ${report.statement.lines} ${report.statement.lines === 1 ? "line" : "lines"}, uploaded ${report.statement.uploadedAt.toISOString().slice(0, 16).replace("T", " ")} UTC by ${report.statement.uploadedByEmail}.`
            : `No ${name} file for ${month} yet.`}
        </p>
        <UploadForm month={month} supplier={supplier} suppliers={suppliers} />
      </section>

      <dl className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {[
          ["Agency paid this month (net)", t.agencyPaidMinor],
          ["Apolles service charge this month", t.serviceChargeMinor],
          ["Supplier billed this month", t.supplierBilledMinor],
          ["Difference to date", t.differenceMinor],
          ["Apolles expense this month", t.expenseMinor],
        ].map(([title, minor]) => (
          <div key={title} className={`${card} p-4`}>
            <dt className="text-xs font-semibold text-subtle">{title}</dt>
            <dd className="mt-1 text-xl font-bold tabular-nums text-ink">{formatUsd(minor as number)}</dd>
          </div>
        ))}
      </dl>

      {report.truncated ? <p className={`${alertInfo} mt-5`}>This month has more than 5,000 bookings: the first 5,000 are shown. Ask for help before relying on the totals.</p> : null}

      <h2 className={`${sectionTitle} mt-6`}>Bookings</h2>
      {report.rows.length === 0 ? (
        <p className={`${emptyState} mt-3`}>No charges, refunds or file lines for {name} in {month}.</p>
      ) : (
        <div className={`${tableWrap} mt-3`}>
          <table className={table}>
            <thead className={thead}>
              <tr>
                <th className={th}>Booking</th>
                <th className={th}>Agency</th>
                <th className={th}>Status</th>
                <th className={`${th} text-right`}>Agency paid this month</th>
                <th className={`${th} text-right`}>Apolles service charge</th>
                <th className={`${th} text-right`}>Supplier billed this month</th>
                <th className={`${th} text-right`}>Difference to date</th>
                <th className={`${th} text-right`}>Change this month</th>
                <th className={th}>Result</th>
              </tr>
            </thead>
            <tbody className={tbody}>
              {report.rows.map((r) => (
                <tr key={r.bookingId} className={tr}>
                  <td data-label="Booking" className={td}>
                    <Link href={`/admin/bookings/${r.bookingId}`} className="font-semibold text-brand hover:underline">
                      {r.reference}
                    </Link>
                    <span className="block text-xs text-muted">{r.itinerary ?? ""}</span>
                  </td>
                  <td data-label="Agency" className={td}>{r.agencyName}</td>
                  <td data-label="Status" className={td}>{r.status}</td>
                  <td data-label="Agency paid this month" className={`${td} text-right tabular-nums`}>{formatUsd(r.agencyPaidMinor)}</td>
                  <td data-label="Apolles service charge" className={`${td} text-right tabular-nums`}>{formatUsd(r.serviceChargeMinor)}</td>
                  <td data-label="Supplier billed this month" className={`${td} text-right tabular-nums`}>{formatUsd(r.supplierBilledMinor)}</td>
                  <td data-label="Difference to date" className={`${td} text-right font-semibold tabular-nums`}>{formatUsd(r.differenceMinor)}</td>
                  <td data-label="Change this month" className={`${td} text-right tabular-nums`}>{formatUsd(r.changeMinor)}</td>
                  <td data-label="Result" className={cell}>
                    <span className={PILL[r.result]}>{RESULT_LABEL[r.result]}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {report.unmatched.length > 0 ? (
        <>
          <h2 className={`${sectionTitle} mt-6`}>Not found in Apolles</h2>
          <p className="mt-1 text-sm text-muted">Lines on the file that name no {name} booking of ours: {formatUsd(t.unmatchedMinor)} in all.</p>
          <div className={`${tableWrap} mt-3`}>
            <table className={table}>
              <thead className={thead}>
                <tr>
                  <th className={th}>Line</th>
                  <th className={th}>Reference</th>
                  <th className={`${th} text-right`}>Supplier billed</th>
                </tr>
              </thead>
              <tbody className={tbody}>
                {report.unmatched.map((l) => (
                  <tr key={l.lineNo} className={tr}>
                    <td data-label="Line" className={`${td} tabular-nums`}>{l.lineNo}</td>
                    <td data-label="Reference" className={`${td} font-mono text-xs`}>{l.reference}</td>
                    <td data-label="Supplier billed" className={`${td} text-right tabular-nums`}>{formatUsd(l.amountMinor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </main>
  );
}
