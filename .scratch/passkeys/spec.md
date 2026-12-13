# Passkeys

Status: ready-for-human

Built on branch `claude/passkey-login-support-c5a208` (ADR-0055); awaiting review.

## Problem

A User signs in with an email, a password and, if they turned it on, a TOTP
code (`internal/auth`). A signed-in session can deploy any Compose, so it is
root on the host (ADR-0051). Passwords can be phished, reused or leaked, and
TOTP codes can be phished in real time too.

A **passkey** (WebAuthn) is a key pair: the private key stays in the User's
phone, computer, password manager or security key, and the panel stores only
the public key. A browser uses a passkey only on the domain it was made for,
so a look-alike site cannot get one. Signing in with it needs the device and
its unlock (fingerprint, face or PIN), which makes it two factors on its own.

## Goal

A User can register several passkeys on their Account page and sign in with
any of them, without typing an email, a password or a TOTP code. The password
stays as the fallback.

## Decisions

| Rule | Value |
|---|---|
| WebAuthn library (Go) | `github.com/go-webauthn/webauthn` |
| WebAuthn helper (web) | `@simplewebauthn/browser` (JSON ↔ `ArrayBuffer`, conditional UI) |
| Relying Party ID | `RELIST_DOMAIN`, lowercased (`config.Install.Domain`) |
| Relying Party name | `Relist Panel` |
| Accepted origin | `https://<RP ID>` with any port; also `http://` when the RP ID is `localhost` or ends in `.localhost` |
| User verification | `required`, at registration and at sign-in |
| Resident key (discoverable) | `required`, so sign-in needs no email |
| Attestation | `none`; the panel does not check device makers |
| Algorithms | the library defaults: ES256/384/512, RS256/384/512, PS256, EdDSA |
| Passkeys per User | at most **20** |
| Challenge lifetime | **5 minutes**, single use |
| Outstanding challenges, in memory | at most **1,000**; the oldest is dropped first |
| Passkey name | 1–64 characters, no control characters; saved at once as the browser's guess (e.g. "iPhone", "Chrome on Mac") or "Passkey", then renamed in place |

### Where passkeys work

- Passkeys work only on the page served at `RELIST_DOMAIN`. The status route
  returns the RP ID. The frontend shows passkey UI only when
  `location.hostname` equals the RP ID and `window.PublicKeyCredential` exists.
- When the panel is reached in any other way, the panel shows no passkey UI
  and the password sign-in works as now. Two examples:
  - by IP
  - through the `127.0.0.1:${RELIST_PORT}` port over an SSH tunnel
- An empty `RELIST_DOMAIN` turns passkeys off: the panel shows no passkey UI,
  and the sign-in and add routes answer `404`. Rename and delete keep working,
  so old passkeys can still be cleared.

### Data

Migration `00060_passkeys.sql`:

- `users.webauthn_user_handle BLOB`, null until the User's first passkey.
  - It is 32 random bytes, never the email or the id. It is the WebAuthn
    `user.id`, so a passkey does not reveal who it belongs to.
  - A separate `CREATE UNIQUE INDEX` makes it unique, because SQLite's
    `ADD COLUMN` cannot carry `UNIQUE`.
- Table `passkeys`:
  - `id INTEGER PRIMARY KEY`
  - `user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE`
  - `rp_id TEXT NOT NULL`: the domain the passkey was made for
  - `credential_id BLOB NOT NULL UNIQUE`
  - `public_key BLOB NOT NULL`: COSE key
  - `sign_count INTEGER NOT NULL`
  - `aaguid BLOB`
  - `transports TEXT`: JSON array, used for `excludeCredentials`
  - `backup_eligible INTEGER NOT NULL`
  - `backup_state INTEGER NOT NULL`: the passkey is synced, e.g. iCloud or a password manager
  - `name TEXT NOT NULL`
  - `created_at INTEGER NOT NULL`
  - `last_used_at INTEGER`
- `sessions.passkey_id INTEGER REFERENCES passkeys(id) ON DELETE CASCADE`.
  - The column is null for a password sign-in.
  - Deleting a passkey ends every session it started, so removing a lost
    phone's passkey also signs that phone out.
- A passkey stores no secret. The public key, the credential id and the
  counter are safe in `panel.db` and its backups.

### Sign-in

The Login page offers passkeys in two ways:

1. **Autofill (conditional UI).** The email field has
   `autocomplete="username webauthn"`. On load, the page starts a conditional
   `navigator.credentials.get`, so the browser lists the User's passkeys under
   the field.
2. **A "Sign in with a passkey" button** above the form. It starts a modal
   request, which also offers "use a phone" (the QR-code flow) and security
   keys.

Routes (both `LevelPublic`, both in `publicPath`):

- `POST /api/auth/passkey/login/options` → `{ceremonyId, publicKey}`
  - The response sets no `allowCredentials`, because the request is
    discoverable.
- `POST /api/auth/passkey/login` with `{ceremonyId, credential}` → the same
  response as `POST /api/auth/login`, and it sets the session cookie.

Rules for `POST /api/auth/passkey/login`:

1. **Serialization:** it holds `loginMu`, like the password sign-in, so the
   counter check and its update cannot race.
2. **Ceremony:** the `ceremonyId` must name a live login challenge. The
   challenge is consumed whether the attempt passes or fails.
3. **Lookup:** the credential id must match a passkey row:
   - whose `rp_id` equals the current RP ID
   - whose `user_handle` equals the User's `webauthn_user_handle`
   - whose User is active: not disabled, and `password_hash` is not null
4. **Verification:** the library verifies the signature, the origin, the
   RP ID hash, and that user presence and user verification are set.
5. **Counter:** if both the stored and the new `sign_count` are non-zero and
   the new one is not greater, the sign-in is refused (reason
   `passkey_counter`). Synced passkeys always report 0, so they skip this check.
6. **On success**, in one transaction:
   - update `sign_count`, `backup_state` and `last_used_at`
   - `recordSuccess`, which clears the failure counter (a running lock is
     left to run out, as after a password sign-in)
   - set `last_login_at`
   - start a session with `passkey_id`

   **TOTP is not asked for.**
7. **The sign-in lock does not apply.** Five wrong passwords lock an account
   for a minute to slow down guessing (`lock.go`).
   - A passkey cannot be guessed, so a locked account can still sign in with
     one. This lets the Owner get in while someone hammers their password.
   - A failed passkey attempt does not count toward the lock.
8. **Failure:** every failure answers `401 "passkey not recognized"` with the
   same body. This includes an unknown credential, a disabled User, a bad
   signature and an expired ceremony. The `auth.login_failed` event carries
   `reason`, one of:
   - `passkey_unknown`
   - `passkey_invalid`
   - `passkey_counter`
   - `passkey_expired`

   The existing per-address limiter still caps these events.

### Managing passkeys (Account page)

There is a new "Passkeys" card under "Two-factor authentication":

- **The list** shows each passkey's name, "Synced" (when `backup_state` is
  set), when it was added and when it was last used.
  - A passkey whose `rp_id` differs from the current RP ID is greyed and
    labelled "Made for `<rp_id>`; it does not work on this domain". It can
    only be deleted.
- **Add a passkey** opens a modal:
  1. The User enters their current password, plus a TOTP code if two-factor
     is on. A wrong password answers `401 "invalid password"`.
  2. The browser's create prompt opens.
  3. The passkey is saved at once under the browser's guess; the User renames
     it in the list. A separate "name it" step was dropped: closing it would
     leave a passkey on the device that the panel never stored.
  - **Why the password is required:** a passkey outlives the session, so a
    stolen cookie must not be able to plant one. The password is checked as
    in two-factor setup: the lock is checked first, and a wrong password or
    code counts as a failure.
- **Rename** works inline and asks for no password.
- **Delete** is confirmed in a modal and asks for no password.
  - Deleting a passkey ends that passkey's sessions, including the current
    one if it started with that passkey. The frontend then goes to the Login
    page.

Routes (all `LevelSignedIn`). Every route acts only on the caller's own
passkeys; another User's passkey id answers `404`.

| Route | Action |
|---|---|
| `POST /api/auth/passkeys/options` with `{password, code?}` → `{ceremonyId, publicKey}` | `passkey.options` (every write route needs an action) |
| `POST /api/auth/passkeys` with `{ceremonyId, credential, name}` | `passkey.create` |
| `PATCH /api/auth/passkeys/{id}` with `{name}` | `passkey.update` |
| `DELETE /api/auth/passkeys/{id}` | `passkey.delete` |

- **Registration options:**
  - `user.id` is the User's `webauthn_user_handle`, which is created on first
    use.
  - `user.name` and `user.displayName` are the User's email.
  - `excludeCredentials` lists the User's passkeys for this RP ID, so the
    same device cannot be added twice.
- **Registration ceremony:** it is bound to the User and to the session that
  asked for it. A finish from another session answers `400`.
- **Limit:** the 21st passkey answers `409 "a User can have at most 20 passkeys"`.
- **Account response:** `GET /api/auth/account` adds `passkeys: [{id, name,
  synced, usable, createdAt, lastUsedAt}]`.
- **Audit detail:**
  - Events carry the passkey's name and id, never key material.
  - A passkey sign-in is `auth.login` with `detail: {method: "passkey", passkey: <name>}`.
  - A password sign-in now carries `method: "password"`.

### Resets and recovery

Passkeys follow two-factor wherever recovery clears it:

- **Admin reset link:** accepting a reset link also deletes the User's
  passkeys. Today it already clears TOTP and ends their sessions
  (`invites.go`).
- **`relist-panel reset-2fa`** also deletes the User's passkeys.
  - Its output says how many it removed.
  - The CLI event `cli.reset_2fa` records `passkeysRemoved`.
- **`reset-password` and `change-email`** leave passkeys alone. `change-email`
  does not change the user handle, so existing passkeys still work. The
  passkey list shows the old email until the User re-registers.
- **Disabled or deleted User:** a disabled User cannot sign in with a passkey,
  because the active-User check covers it. Deleting a User deletes their
  passkeys through the cascade.
- **Admin view:** the Users page shows the number of passkeys next to
  "Two-factor". `GET /api/users` adds `passkeyCount`. Admins cannot delete another User's
  passkeys one by one; a reset does that.

### Domain changes and server migration

- A passkey works only for the domain it was made on.
  - A server migration does not copy `RELIST_DOMAIN` (ADR-0018), and an
    operator may change it.
  - In either case, old passkeys stay in `panel.db` but stop working. They
    show as "Made for `<old domain>`" on the Account page.
- The User signs in with their password and adds new passkeys. Nothing
  deletes the old ones automatically, so returning to the old domain makes
  them work again.

## Testing

- **Go unit tests** (`internal/auth`):
  - Use a software authenticator that the test controls, through the
    library's test helpers or a small ES256 signer. Cover:
    - registration and sign-in
    - wrong origin and wrong RP ID
    - user verification missing
    - counter going backwards
    - expired or reused ceremony
    - a disabled User
    - a locked account still signing in
    - a passkey of another domain
    - deleting a passkey ending its sessions
    - a reset link and `reset-2fa` removing passkeys
    - the 20-passkey limit
  - Route table tests already fail for an unclassified route. Add the new
    routes to `authz.Routes` and `authz.Actions`.
- **Web tests:**
  - the Account page card, with list, add, rename and delete
  - the Login page button, shown only when the hostname matches
- **e2e (Playwright):**
  - Use CDP's `WebAuthn.addVirtualAuthenticator` (internal transport,
    resident keys, user verification on) to add a passkey on Account, sign
    out, sign in with it, and delete it.
  - The spec must open the panel at its `RELIST_DOMAIN` host from
    `.data/e2e/env`. The sandbox uses `panel.localhost`.

## Documentation

- **New ADR `0055-passkeys.md`**, covering:
  - passkeys skip TOTP
  - the lock does not apply
  - the password stays the fallback
  - the RP ID is `RELIST_DOMAIN`
  - sessions end with their passkey
- **`CONTEXT.md`**: add **Passkey** to the glossary. _Avoid_: security key
  (that is one kind of device that holds one), WebAuthn credential (in UI text).
- **README sign-in section:** explain passkeys and that they need the panel's
  domain.

## Out of scope

- Accounts without a password (passkey only)
- A passkey as a second factor after the password
- Admins deleting a single passkey of another User
- Checking attestation or allowing only certain authenticators
- Several RP IDs or related origins (`/.well-known/webauthn`)
- Asking for a passkey again before dangerous actions
- A list of a User's sessions
