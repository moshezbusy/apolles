import type { Metadata } from "next";
import { alertInfo, card, pageTitle, sectionTitle } from "@/components/ui";
import { requireAdmin } from "@/server/auth/guards";
import { RECOVERY_CODE_COUNT, countUnusedRecoveryCodes } from "@/server/auth/recovery-codes";
import { freshlySignedIn } from "./fresh";
import { MAX_PASSKEYS, listPasskeys } from "@/server/auth/passkeys";
import { formatDmy } from "@/components/date-picker/calendar";
import { AddPasskeyForm, RemovePasskeyButton } from "./passkey-forms";
import { RecoveryCodesForm } from "./recovery-form";

export const metadata: Metadata = { title: "Security · Admin · Apolles", robots: { index: false, follow: false } };

const day = (date: Date) => formatDmy(date.toISOString().slice(0, 10));

// Admin security: devices that sign in with a fingerprint or face instead of the 6-digit code,
// and recovery codes for signing in when the phone with the authenticator app is lost. A new admin lands here right after setting up the authenticator.
export default async function SecurityPage() {
  const { userId } = await requireAdmin();
  const [unused, fresh, passkeys] = await Promise.all([countUnusedRecoveryCodes(userId), freshlySignedIn(), listPasskeys(userId)]);
  return (
    <main className="mx-auto w-[min(760px,calc(100%-40px))] flex-1 py-8">
      <h1 className={pageTitle}>Security</h1>
      <section aria-labelledby="passkeys-title" className={`${card} mt-5 p-6`}>
        <h2 id="passkeys-title" className={sectionTitle}>
          Fingerprint or face sign-in
        </h2>
        <p className="mt-2 text-sm text-ink">
          After your password, use your fingerprint or face instead of the 6-digit code.
        </p>
        {/* Read out when a device is added or removed. */}
        <p role="status" className="sr-only">
          {passkeys.length === 1 ? "1 device added" : `${passkeys.length} devices added`}
        </p>
        {passkeys.length > 0 ? (
          <ul className="mt-4 divide-y divide-line border-y border-line">
            {passkeys.map((passkey) => (
              <li key={passkey.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0 flex-1 basis-[170px]">
                  <p className="break-words text-sm font-semibold text-ink">{passkey.name}</p>
                  <p className="mt-0.5 text-xs text-muted">
                    Added {day(passkey.createdAt)} · {passkey.lastUsedAt ? `Last used ${day(passkey.lastUsedAt)}` : "Not used yet"}
                  </p>
                </div>
                <RemovePasskeyButton id={passkey.id} name={passkey.name} />
              </li>
            ))}
          </ul>
        ) : null}
        <div className="mt-4">
          {passkeys.length < MAX_PASSKEYS ? (
            <AddPasskeyForm key={passkeys.length} needCode={!fresh} />
          ) : (
            <p className="text-sm text-muted">You can add up to {MAX_PASSKEYS} devices. Remove one first.</p>
          )}
        </div>
      </section>
      <section aria-labelledby="recovery-title" className={`${card} mt-5 p-6`}>
        <h2 id="recovery-title" className={sectionTitle}>
          Recovery codes
        </h2>
        <p className="mt-2 text-sm text-ink">
          If you lose the phone with your authenticator app, sign in with one of these codes instead of the 6-digit code. Each code works once.
        </p>
        <p className="mt-3 text-sm font-semibold text-ink">
          {unused === 0 ? "You have no recovery codes." : `${unused} of ${RECOVERY_CODE_COUNT} codes unused.`}
        </p>
        {unused === 0 ? (
          <p role="status" className={`${alertInfo} mt-3`}>
            Make your recovery codes now, so that a lost phone does not lock you out of the admin.
          </p>
        ) : null}
        <div className="mt-4">
          <RecoveryCodesForm unused={unused} needCode={!fresh} />
        </div>
      </section>
    </main>
  );
}
