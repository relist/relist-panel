-- +goose Up
-- Alerts, the Notification channels they are sent to, and the outbox between
-- them (ADR-0056). Times are unix seconds.

-- type has no CHECK: SQLite cannot change one without rebuilding the table,
-- and more types may come. secret is the bot token, or the whole URL of a
-- Discord or generic webhook; config holds what may be shown.
CREATE TABLE notification_channels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    type TEXT NOT NULL,
    config TEXT NOT NULL DEFAULT '{}',
    secret TEXT NOT NULL,
    signing_secret TEXT NOT NULL DEFAULT '',
    kinds TEXT NOT NULL,
    last_test_at INTEGER,
    last_test_ok INTEGER NOT NULL DEFAULT 0,
    last_test_error TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

-- No foreign keys: an Alert outlives what it names. path is the panel page
-- without the host.
CREATE TABLE alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    subject TEXT NOT NULL,
    lasting INTEGER NOT NULL,
    stage TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL,
    place TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL DEFAULT '',
    detail TEXT NOT NULL DEFAULT '',
    path TEXT NOT NULL DEFAULT '',
    since INTEGER NOT NULL,
    opened_at INTEGER NOT NULL,
    closed_at INTEGER,
    close_reason TEXT NOT NULL DEFAULT ''
        CHECK (close_reason IN ('', 'ended', 'stopped', 'deleted', 'migrated'))
);
-- One lasting problem has at most one open Alert.
CREATE UNIQUE INDEX alerts_open ON alerts(kind, subject) WHERE lasting = 1 AND closed_at IS NULL;

-- finished_at is when the row was sent or given up.
CREATE TABLE notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    alert_id INTEGER NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
    channel_id INTEGER NOT NULL REFERENCES notification_channels(id) ON DELETE CASCADE,
    change TEXT NOT NULL CHECK (change IN ('opened', 'stage', 'ended')),
    stage TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL,
    text TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at INTEGER NOT NULL,
    error TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    finished_at INTEGER
);
CREATE INDEX notifications_waiting ON notifications(channel_id, id) WHERE status = 'pending';
CREATE INDEX notifications_alert ON notifications(alert_id);

CREATE TABLE notification_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    panel_version_reported TEXT NOT NULL DEFAULT ''
);
INSERT INTO notification_state (id) VALUES (1);

-- When a Critical CVE was reported. Only the ones rated Critical now are
-- stamped: their page already shows them, and one known as High must still be
-- reported if it becomes Critical.
ALTER TABLE vulnerability_first_seen ADD COLUMN notified_at INTEGER;
UPDATE vulnerability_first_seen SET notified_at = CAST(strftime('%s', 'now') AS INTEGER)
WHERE vuln_id IN (SELECT vuln_id FROM image_findings WHERE severity = 'CRITICAL');

-- +goose Down
ALTER TABLE vulnerability_first_seen DROP COLUMN notified_at;
DROP TABLE notification_state;
DROP TABLE notifications;
DROP TABLE alerts;
DROP TABLE notification_channels;
