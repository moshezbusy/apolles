import Link from "next/link";
import { PublicHeader, Wordmark, publicHeaderLink } from "@/components/PublicHeader";
import { card, eyebrow as eyebrowClass } from "@/components/ui";
import { supportContact } from "@/server/app-info";

// Frame of the signed-out pages (mockups 04, 05, 06): wordmark header (with an optional link,
// e.g. "Join Apolles" on sign-in), a centered card under a serif title, and the dark footer with
// Support and Terms. No agent or admin menu: the half-signed-in admin (2FA) must not see it.
export function AuthShell({
  eyebrow,
  title,
  subtitle,
  wide = false,
  headerLink,
  children,
}: {
  eyebrow?: string;
  title?: string;
  subtitle?: string;
  wide?: boolean;
  // A link on the right of the header (the sign-in page offers "Join Apolles"). Not on 2FA pages.
  headerLink?: { href: string; label: string };
  children: React.ReactNode;
}) {
  const support = supportContact();
  return (
    <div className="flex min-h-screen flex-1 flex-col bg-canvas">
      <PublicHeader>
        {headerLink ? (
          <Link href={headerLink.href} className={`ml-auto ${publicHeaderLink}`}>
            {headerLink.label}
          </Link>
        ) : null}
      </PublicHeader>

      <main className="flex flex-1 items-center justify-center px-4 py-16">
        <div className={`w-full ${wide ? "max-w-[520px]" : "max-w-[430px]"}`}>
          {title ? (
            <div className="mb-6 text-center">
              {eyebrow ? <p className={`mb-3 ${eyebrowClass}`}>{eyebrow}</p> : null}
              <h1 className="mb-3 text-[40px] font-bold leading-none tracking-[-0.035em] text-ink sm:text-[44px]">
                {title}
              </h1>
              {subtitle ? <p className="text-sm text-muted-2">{subtitle}</p> : null}
            </div>
          ) : null}
          <section className={card}>
            <div className="p-6">{children}</div>
          </section>
        </div>
      </main>

      <footer className="bg-footer py-7 text-line-strong">
        <div className="mx-auto w-[min(1180px,calc(100%-40px))]">
          <p className="text-2xl">
            <Wordmark className="text-2xl" />
          </p>
          <p className="text-xs text-night-muted">Hotel booking tools for verified travel professionals.</p>
          <nav aria-label="Footer" className="mt-3 flex flex-wrap gap-4 text-xs">
            {support.email ? (
              <a href={`mailto:${support.email}`} className="hover:text-paper">
                Support
              </a>
            ) : null}
            <Link href="/terms" className="hover:text-paper">
              Terms and Privacy
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
