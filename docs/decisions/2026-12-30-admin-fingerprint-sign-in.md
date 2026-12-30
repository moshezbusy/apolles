# Admin sign-in with a fingerprint or face (30/12/2026)

**Owner decision (chat, 30/12/2026):** an admin may use a fingerprint or face instead of the
6-digit authenticator code. The approved spec names only the authenticator code (TOTP); this
adds a second way and removes nothing.

## What it does

- Admins only. The password always comes first; the fingerprint replaces only the 6-digit code.
- It is a passkey (WebAuthn). The device checks the fingerprint, face or its own PIN and signs a
  one-time request. Apolles stores a public key, never a fingerprint.
- A device is added on Admin > Security, up to 10 per admin. This needs the authenticator code,
  unless a code was entered in the last 10 minutes. A sign-in with a passkey never counts as that.
- The authenticator code and the recovery codes keep working, for a lost or replaced device.
- An email tells the admin when a device is added. Removing a device also signs out every other
  browser that signed in with a fingerprint or face.
- A passkey never clears the count of wrong codes.
- A refused passkey does not count toward the 15-minute code lock (a signature cannot be guessed),
  but uses the same per-IP limit. While the lock is on, a passkey is refused too.
- Passkeys belong to the site address in `APP_URL`. If the address changes, devices are added again.

## Library

`@simplewebauthn/server` 14.2.1 and `@simplewebauthn/browser` 14.2.0, exact versions. Checking
WebAuthn answers by hand (CBOR, COSE keys, signatures) is easy to get wrong, so a known library
does it.

| Checked | Result |
|---|---|
| License | MIT |
| Install scripts | None, in both packages |
| Published from | Public build with provenance, both packages |
| `pnpm audit` after adding | No finding in the 25 added packages (2 moderate findings are in eslint tools that were already here) |
| Maintainers | One person: a risk we accept, limited by exact versions and the lockfile |
| Not checked | OSV database and the GitHub repository's health (not reachable from the build session) |

The browser package is loaded only on the two admin pages.
