# Passkeys sign a User in without a password or a code

A signed-in session is root on the host (ADR-0051), and it was reachable only through a password and, for those who turned it on, a TOTP code. Both can be phished, and a password can be reused or leaked. A passkey (WebAuthn) is a key pair whose private half never leaves the person's phone, computer, password manager or security key; the browser uses it only on the domain it was made for, so a look-alike site cannot get one.

**Decision:** a User may keep up to 20 passkeys and sign in with any of them, with no email, password or code. The password stays the fallback.

- **The Relying Party is `RELIST_DOMAIN`.** The panel accepts a ceremony only from a page at `https://<RELIST_DOMAIN>` on any port, or plain `http://` when the domain is `localhost` or ends in `.localhost`, which browsers treat as secure. `GET /api/auth/status` names the domain as `passkeyRpId`, and the frontend shows passkey controls only on a page served there. An empty domain turns passkeys off.
- **A passkey sign-in asks for no TOTP code.** Every ceremony requires user verification, so a passkey is already two factors: the device and its fingerprint, face or PIN.
- **The sign-in lock does not apply to passkeys.** The lock slows password guessing; a passkey cannot be guessed, so a locked account still signs in with one, and a failed passkey does not count toward the lock. A successful one clears the failure counter as a password sign-in does.
- **Discoverable credentials only.** Sign-in names no User: the browser lists every passkey it holds for the domain, under the email field (conditional UI) or behind a "Sign in with a passkey" button.
- **The WebAuthn user.id is 32 random bytes** (`users.webauthn_user_handle`), made with a User's first passkey, so a passkey does not carry the email or the row id.
- **Adding a passkey asks for the password**, and the code when two-factor is on, as two-factor setup does. A passkey outlives the session, so a stolen cookie must not be able to plant one. The registration is bound to the session that asked for it.
- **A session records the passkey that started it** (`sessions.passkey_id`, `ON DELETE CASCADE`). Deleting a passkey, say a lost phone's, signs out every session it started.
- **Recovery removes passkeys with two-factor:** accepting an admin's reset link and `relist-panel reset-2fa` both delete the User's passkeys. `reset-password` and `change-email` keep them.
- **Ceremonies live in memory,** single use, for 5 minutes, at most 1,000 at once with the oldest dropped first: the sign-in options are public. A restart only means pressing the button again.
- **The library is `github.com/go-webauthn/webauthn`**, with `none` attestation; the web side uses `@simplewebauthn/browser`.

Every refused passkey sign-in answers the same `401 passkey not recognized`; the `auth.login_failed` event says why (`passkey_unknown`, `passkey_invalid`, `passkey_counter`, `passkey_expired`). A sign-in is `auth.login` with `method` `password` or `passkey`. Adding, renaming and deleting are `passkey.create`, `passkey.update` and `passkey.delete`; a passed password check before adding is `passkey.options`.

## Considered options

**A passkey as a second factor after the password.** Rejected: it keeps the phishable step and adds a prompt, while user verification already gives the second factor.

**Accounts without a password.** Not now: a passkey works only on `RELIST_DOMAIN`, and the panel is also reached by IP or an SSH tunnel, where only the password works.

**Checking attestation or allowing only some authenticators.** Rejected: it would refuse synced passkeys from password managers and phones, which are what most people have, and the panel trusts its Users' devices already.

**Ceremonies in the database.** Rejected: they last minutes, and the panel has one SQLite connection that a public endpoint should not write on every press.

## Consequences

- A panel reached only by IP or through the `127.0.0.1` port has no passkeys, and its Account page says where they work.
- A passkey works only on the domain it was made for. A server migration does not copy `RELIST_DOMAIN` (ADR-0018), so after one to another domain the old passkeys stay in `panel.db`, are listed as "Made for <old domain>" and do not work until the panel is back on that domain. The User signs in with the password and adds new ones.
- Synced passkeys report a signature counter of 0, so the counter catches a cloned key only for authenticators that count.
- Spec: `.scratch/passkeys/spec.md`.
