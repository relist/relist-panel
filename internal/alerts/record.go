package alerts

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

// keepFor is how long an Alert that is over is kept.
const keepFor = 30 * 24 * time.Hour

// Event is a problem as its producer or the watcher describes it. Detail is
// the only field an error's own text may be in: it is shown in the panel and
// never sent. Path is a panel page without the host.
type Event struct {
	Kind                             Kind
	Subject, Stage                   string
	Title, Place, Text, Detail, Path string
	Since                            time.Time
}

// Alert is one recorded Event. A lasting one is open until ClosedAt.
type Alert struct {
	ID int64
	Event
	Lasting     bool
	OpenedAt    time.Time
	ClosedAt    *time.Time
	CloseReason string // ended, stopped, deleted, migrated
}

// The changes of an Alert a Notification can tell.
const (
	changeOpened = "opened"
	changeStage  = "stage"
	changeEnded  = "ended"
)

const alertColumns = `id, kind, subject, lasting, stage, title, place, text, detail, path, since, opened_at, closed_at, close_reason`

func scanAlert(row scanner) (Alert, error) {
	var a Alert
	var since, opened int64
	var closed sql.NullInt64
	if err := row.Scan(&a.ID, &a.Kind, &a.Subject, &a.Lasting, &a.Stage, &a.Title, &a.Place, &a.Text, &a.Detail, &a.Path,
		&since, &opened, &closed, &a.CloseReason); err != nil {
		return Alert{}, err
	}
	a.Since, a.OpenedAt, a.ClosedAt = time.Unix(since, 0).UTC(), time.Unix(opened, 0).UTC(), timeOf(closed)
	return a, nil
}

// Raise records e and queues one Notification for each channel that has its
// kind. A lasting problem that already has an open Alert is ErrAlreadyOpen.
func (s *Store) Raise(ctx context.Context, tx *sql.Tx, e Event, now time.Time) (int64, error) {
	res, err := tx.ExecContext(ctx, `INSERT INTO alerts
		(kind, subject, lasting, stage, title, place, text, detail, path, since, opened_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		e.Kind, e.Subject, e.Kind.Lasting(), e.Stage, e.Title, e.Place, e.Text, e.Detail, e.Path, e.Since.Unix(), now.Unix())
	if isUnique(err) {
		return 0, ErrAlreadyOpen
	}
	if err != nil {
		return 0, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return 0, err
	}
	return id, notifyKind(ctx, tx, id, changeOpened, e, now)
}

// notifyKind queues a Notification for each channel that has e's kind now.
func notifyKind(ctx context.Context, tx *sql.Tx, alertID int64, change string, e Event, now time.Time) error {
	_, err := tx.ExecContext(ctx, `INSERT INTO notifications (alert_id, channel_id, change, stage, title, text, next_attempt_at, created_at)
		SELECT ?, c.id, ?, ?, ?, ?, ?, ? FROM notification_channels c
		WHERE EXISTS (SELECT 1 FROM json_each(c.kinds) WHERE value = ?) ORDER BY c.id`,
		alertID, change, e.Stage, e.Title, e.Text, now.Unix(), now.Unix(), e.Kind)
	return err
}

// Worsen moves an open Alert to e's stage and tells every channel that has its
// kind.
func (s *Store) Worsen(ctx context.Context, id int64, e Event, now time.Time) error {
	return s.InTx(ctx, func(tx *sql.Tx) error {
		if err := changedOne(tx.ExecContext(ctx, `UPDATE alerts SET stage = ?, title = ?, text = ? WHERE id = ? AND closed_at IS NULL`,
			e.Stage, e.Title, e.Text, id)); err != nil {
			return err
		}
		return notifyKind(ctx, tx, id, changeStage, e, now)
	})
}

// Correct changes what an open Alert says and tells nobody.
func (s *Store) Correct(ctx context.Context, id int64, e Event) error {
	return changedOne(s.db.ExecContext(ctx, `UPDATE alerts SET stage = ?, title = ?, text = ? WHERE id = ? AND closed_at IS NULL`, e.Stage, e.Title, e.Text, id))
}

// End closes an Alert whose problem is over. It tells the channels that were
// told of it or are about to be, whatever kinds they have now.
func (s *Store) End(ctx context.Context, id int64, title, text string, now time.Time) error {
	return s.InTx(ctx, func(tx *sql.Tx) error {
		if err := closeAlert(ctx, tx, id, "ended", now); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO notifications (alert_id, channel_id, change, stage, title, text, next_attempt_at, created_at)
			SELECT DISTINCT n.alert_id, n.channel_id, ?, a.stage, ?, ?, ?, ? FROM notifications n JOIN alerts a ON a.id = n.alert_id
			WHERE n.alert_id = ? AND n.status IN ('pending', 'sent') ORDER BY n.channel_id`,
			changeEnded, title, text, now.Unix(), now.Unix(), id)
		return err
	})
}

// Drop closes an Alert and tells nobody: what it is about was stopped or
// deleted, it did not recover.
func (s *Store) Drop(ctx context.Context, id int64, reason string, now time.Time) error {
	return closeAlert(ctx, s.db, id, reason, now)
}

func closeAlert(ctx context.Context, q querier, id int64, reason string, now time.Time) error {
	return changedOne(q.ExecContext(ctx, `UPDATE alerts SET closed_at = ?, close_reason = ? WHERE id = ? AND lasting = 1 AND closed_at IS NULL`,
		now.Unix(), reason, id))
}

// OpenAlerts is every lasting Alert whose problem is not over, oldest first.
func (s *Store) OpenAlerts(ctx context.Context) ([]Alert, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+alertColumns+` FROM alerts WHERE lasting = 1 AND closed_at IS NULL ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Alert{}
	for rows.Next() {
		a, err := scanAlert(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// Prune deletes the Alerts that were over 30 days ago, with their
// Notifications. An open Alert stays.
func (s *Store) Prune(ctx context.Context, now time.Time) error {
	before := now.Add(-keepFor).Unix()
	_, err := s.db.ExecContext(ctx, `DELETE FROM alerts WHERE (lasting = 0 AND opened_at < ?) OR closed_at < ?`, before, before)
	return err
}

// ClearCopied makes a database copied by a Migration the new host's: what the
// old host had not sent is dropped, and its open Alerts close without a
// message. The new host's watcher finds what is still wrong.
func (s *Store) ClearCopied(ctx context.Context, now time.Time) error {
	return s.InTx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM notifications WHERE status = 'pending'`); err != nil {
			return err
		}
		_, err := tx.ExecContext(ctx, `UPDATE alerts SET closed_at = ?, close_reason = 'migrated' WHERE lasting = 1 AND closed_at IS NULL`, now.Unix())
		return err
	})
}

// ComposeRef names Compose id, or answers ErrNotFound when it was deleted.
func (s *Store) ComposeRef(ctx context.Context, id int64) (ComposeRef, error) {
	r := ComposeRef{ComposeID: id}
	err := s.db.QueryRowContext(ctx, `SELECT p.id, p.name, e.id, e.name, c.name FROM composes c
		JOIN environments e ON e.id = c.environment_id JOIN projects p ON p.id = e.project_id WHERE c.id = ?`, id).
		Scan(&r.ProjectID, &r.Project, &r.EnvironmentID, &r.Environment, &r.Compose)
	if errors.Is(err, sql.ErrNoRows) {
		return ComposeRef{}, ErrNotFound
	}
	return r, err
}

// newVersion stores version as the last one reported and answers whether it
// was not already.
func newVersion(ctx context.Context, tx *sql.Tx, version string) (bool, error) {
	res, err := tx.ExecContext(ctx, `UPDATE notification_state SET panel_version_reported = ? WHERE id = 1 AND panel_version_reported <> ?`, version, version)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n > 0, err
}
