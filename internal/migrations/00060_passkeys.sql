-- Passkeys (.scratch/passkeys/spec.md, ADR-0055). A User signs in with any of
-- their passkeys instead of a password and a code. The panel keeps only each
-- passkey's public key, so nothing here is a secret.

-- +goose Up
-- The WebAuthn user.id: 32 random bytes made with the User's first passkey,
-- never the email or the row id. ADD COLUMN cannot carry UNIQUE.
ALTER TABLE users ADD COLUMN webauthn_user_handle BLOB;
CREATE UNIQUE INDEX users_webauthn_user_handle_idx ON users (webauthn_user_handle);

CREATE TABLE passkeys (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    -- The domain the passkey was made for; it works only there.
    rp_id TEXT NOT NULL,
    credential_id BLOB NOT NULL UNIQUE,
    public_key BLOB NOT NULL,
    sign_count INTEGER NOT NULL DEFAULT 0,
    aaguid BLOB,
    -- JSON array of the transports the browser reported.
    transports TEXT NOT NULL DEFAULT '[]',
    backup_eligible INTEGER NOT NULL DEFAULT 0,
    backup_state INTEGER NOT NULL DEFAULT 0,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER
);
CREATE INDEX passkeys_user_id_idx ON passkeys (user_id);

-- The passkey a session signed in with; null for a password sign-in.
-- Deleting a passkey ends the sessions it started.
ALTER TABLE sessions ADD COLUMN passkey_id INTEGER REFERENCES passkeys(id) ON DELETE CASCADE;
CREATE INDEX sessions_passkey_id_idx ON sessions (passkey_id);

-- +goose Down
DROP INDEX sessions_passkey_id_idx;
ALTER TABLE sessions DROP COLUMN passkey_id;
DROP TABLE passkeys;
DROP INDEX users_webauthn_user_handle_idx;
ALTER TABLE users DROP COLUMN webauthn_user_handle;
