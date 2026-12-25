import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { LedgerEntryType } from "@/generated/prisma/enums";
import { alertError, card, cell, emptyState, link, pageTitle, sectionTitle, table, tableWrap, tbody, td, th, thead, tr } from "@/components/ui";
import { formatUsd } from "@/lib/money";
import { getAgencyInvitation } from "@/server/admin/agencies";
import { getAgencyWallet } from "@/server/admin/money";
import { requireAdmin } from "@/server/auth/guards";
import { ruleLabel, serviceChargeRuleFor } from "@/server/service-charge";
import { setAgencyServiceChargeAction } from "../../../service-charge/actions";
import { APPROVAL_WARNING, ruleFormValue } from "../../../service-charge/parts";
import { ServiceChargeForm } from "../../../service-charge/service-charge-form";
import { resendSetupEmailAction } from "../../actions";
import { SetupEmailForm } from "../../setup-email-form";
import { confirmTopupAction, recordAdjustmentAction, recordPayoutAction } from "./actions";
import { AdjustmentForm, PayoutForm, TopupForm } from "./wallet-forms";

export const metadata: Metadata = { title: "Wallet · Apolles", robots: { index: false, follow: false } };

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ cursor?: string | string[]; email?: string | string[] }>;
};

const TYPE_LABEL: Record<LedgerEntryType, string> = {
  TOPUP_BANK: "Bank top-up",
  HOLD: "Hold",
  HOLD_RELEASE: "Hold released",
  CHARGE: "Charge",
  REFUND: "Refund",
  PAYOUT: "Payout",
  ADJUSTMENT: "Adjustment",
};

function formatWhen(date: Date): string {
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

export default async function AgencyWalletPage({ params, searchParams }: Props) {
  await requireAdmin();
  const { id } = await params;
  const { cursor, email } = await searchParams;
  const walletPath = `/admin/agencies/${encodeURIComponent(id)}/wallet`;

  let wallet;
  try {
    wallet = await getAgencyWallet(id, typeof cursor === "string" && cursor ? cursor : undefined);
  } catch (error) {
    if (error instanceof Error && error.message === "Invalid cursor") redirect(walletPath);
    throw error;
  }
  if (!wallet) notFound();
  const { agency, balance } = wallet;
  // The agent who was invited and has not set a password yet (after "New agency" or an approved
  // application). ?email=failed comes from the approval when the set-up email could not be sent.
  const [invitation, charge] = await Promise.all([getAgencyInvitation(agency.id), serviceChargeRuleFor(agency.id)]);
  const ownCharge = agency.serviceChargeType !== null && agency.serviceChargeValue !== null;

  // A fresh key for each render of the payout / adjustment forms: posting the same form twice
  // (double click, retry) records the entry once. After each post the page renders again with
  // new keys, so the key cannot tell the same entry typed a second time: the server stops an
  // entry that looks like one just recorded and asks the admin to confirm again (money.ts).
  const payoutKey = randomUUID();
  const adjustmentKey = randomUUID();

  return (
    <main className="flex-1">
      <div className="mx-auto flex w-[min(1260px,calc(100%-40px))] flex-col gap-6 pb-16 pt-8">
        <div>
          <Link href="/admin/agencies" className={link}>
            ← Agencies
          </Link>
          <h1 className={`mt-3 ${pageTitle}`}>{agency.name}</h1>
          <p className="mt-1 text-[13px] text-muted">
            Bank reference <span className="font-mono font-semibold text-ink">{agency.bankReference}</span>
          </p>
        </div>

        {invitation?.pending ? (
          <section aria-label="Invitation" className={`${card} flex flex-col gap-3 p-6`}>
            {email === "failed" ? (
              <p role="alert" className={alertError}>
                The agency was opened, but the set-up email to the agent could not be sent. Send it again below.
              </p>
            ) : null}
            <h2 className={sectionTitle}>Invited, not signed in yet</h2>
            <p className="text-sm text-muted">
              <span className="font-semibold text-ink">{invitation.agentEmail}</span> has not set a password yet. The set-up link in the email works for 72 hours;
              sending it again makes the earlier link stop working.
            </p>
            <SetupEmailForm agencyId={agency.id} action={resendSetupEmailAction} />
          </section>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <div className={`${card} p-6`}>
            <p className="text-xs font-semibold text-muted">Available balance</p>
            <p className="mt-1 text-[28px] font-bold tabular-nums text-brand">{formatUsd(balance.balanceCents)}</p>
          </div>
          <div className={`${card} p-6`}>
            <p className="text-xs font-semibold text-muted">Held for bookings</p>
            <p className="mt-1 text-[28px] font-bold tabular-nums text-ink">{formatUsd(balance.heldCents)}</p>
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-3">
          <TopupForm agencyId={agency.id} agencyName={agency.name} action={confirmTopupAction} />
          <PayoutForm
            agencyId={agency.id}
            agencyName={agency.name}
            idempotencyKey={payoutKey}
            action={recordPayoutAction}
          />
          <AdjustmentForm
            agencyId={agency.id}
            agencyName={agency.name}
            idempotencyKey={adjustmentKey}
            action={recordAdjustmentAction}
          />
        </div>

        <section aria-label="Apolles service charge" className={`${card} flex flex-col gap-3 p-6`}>
          <h2 className={sectionTitle}>
            Apolles service charge: {ruleLabel(charge)} {ownCharge ? "(this agency's own)" : "(the default)"}
          </h2>
          <ServiceChargeForm
            action={setAgencyServiceChargeAction}
            agencyId={agency.id}
            type={ownCharge ? agency.serviceChargeType! : ""}
            value={ownCharge ? ruleFormValue({ type: agency.serviceChargeType!, value: agency.serviceChargeValue! }) : ""}
            canClear
            warning={APPROVAL_WARNING}
          />
          <Link href="/admin/service-charge" className={link}>
            The default for every agency →
          </Link>
        </section>

        <section>
          <h2 className="mb-3 text-lg font-bold text-ink">Ledger history</h2>
          {wallet.entries.length === 0 ? (
            <p className={emptyState}>No entries yet.</p>
          ) : (
            <div className={tableWrap}>
              <table className={table}>
                <thead className={thead}>
                  <tr>
                    <th className={th}>Date</th>
                    <th className={th}>Type</th>
                    <th className={`${th} text-right`}>Amount</th>
                    <th className={th}>Reason</th>
                    <th className={th}>Booking</th>
                  </tr>
                </thead>
                <tbody className={tbody}>
                  {wallet.entries.map((entry) => (
                    <tr key={entry.id} className={tr}>
                      <td data-label="Date" className={`${cell} whitespace-nowrap text-[13px] text-muted`}>{formatWhen(entry.createdAt)}</td>
                      <td data-label="Type" className={`${td} font-semibold`}>{TYPE_LABEL[entry.type]}</td>
                      <td data-label="Amount" className={`${td} whitespace-nowrap text-right font-bold tabular-nums`}>
                        {formatUsd(entry.amountCents)}
                      </td>
                      <td data-label="Reason" className={td}>{entry.reason}</td>
                      <td data-label="Booking" className={`${cell} font-mono text-[13px] text-muted`}>{entry.bookingRef ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {wallet.nextCursor ? (
            <Link
              href={`${walletPath}?cursor=${encodeURIComponent(wallet.nextCursor)}`}
              className={`mt-4 inline-block ${link}`}
            >
              Load more
            </Link>
          ) : null}
        </section>
      </div>
    </main>
  );
}
