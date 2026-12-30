import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/AuthShell";
import { SignOutButton } from "@/components/SignOutButton";
import { link } from "@/components/ui";
import { requireAdminPendingTotp } from "@/server/auth/guards";
import { hasPasskeys } from "@/server/auth/passkeys";
import { verifyRecoveryCodeAction, verifyTotpAction } from "./actions";
import { RecoveryCodeForm, TotpCodeForm } from "./code-form";
import { PasskeySignIn } from "./passkey-sign-in";

export const metadata: Metadata = {
  title: "Two-step verification · Apolles",
  robots: { index: false, follow: false },
};

export default async function TwoFactorPage() {
  const { userId, totpConfirmed } = await requireAdminPendingTotp();
  if (!totpConfirmed) redirect("/admin/2fa/setup");
  const passkey = await hasPasskeys(userId);

  return (
    <AuthShell
      eyebrow="Admin"
      title="Two-step verification"
      subtitle={passkey ? "Use your fingerprint or face, or the code from your authenticator app." : "Enter the 6-digit code from your authenticator app."}
    >
      {passkey ? (
        <>
          <PasskeySignIn />
          <p className="my-4 text-center text-[13px] text-muted">or</p>
        </>
      ) : null}
      <TotpCodeForm action={verifyTotpAction} secondary={passkey} />

      {/* Lost phone: one of the recovery codes made after setup (security page). */}
      <details className="mt-4 border-t border-cream pt-3.5">
        <summary className={`${link} cursor-pointer`}>Lost your phone? Use a recovery code</summary>
        <div className="mt-3">
          <RecoveryCodeForm action={verifyRecoveryCodeAction} />
        </div>
      </details>

      {/* Half signed in (password done, code not yet): Sign out ends this session. */}
      <div className="mt-4 border-t border-cream pt-3.5 text-center">
        <SignOutButton className={link} />
      </div>
    </AuthShell>
  );
}
