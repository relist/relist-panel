package alerts

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"relist-panel/internal/alerts/send"
)

// maxBatch is the most rows any channel takes in one message.
const maxBatch = 100

// Row is one waiting Notification, with what a message says of its Alert. It
// has no detail: an error's own text is never sent.
type Row struct {
	ID       int64
	Attempts int
	Path     string
	send.Notification
}

// Batch is a channel whose oldest waiting Notification is due, with all that
// wait for it, oldest first.
type Batch struct {
	Channel Channel
	Rows    []Row
}

// oldestWaiting is each channel's first waiting row. A channel is due when it
// is, so what comes after a failing one waits behind it.
const oldestWaiting = ` FROM notifications WHERE id IN
	(SELECT MIN(id) FROM notifications WHERE status = 'pending' GROUP BY channel_id)`

// Due is every channel with something to send now.
func (s *Store) Due(ctx context.Context, now time.Time) ([]Batch, error) {
	ids, err := s.dueChannels(ctx, now)
	if err != nil {
		return nil, err
	}
	out := []Batch{}
	for _, id := range ids {
		b := Batch{}
		b.Channel, err = s.Channel(ctx, id)
		if errors.Is(err, ErrNotFound) {
			continue // deleted since
		}
		if err != nil {
			return nil, err
		}
		if b.Rows, err = s.waiting(ctx, id); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, nil
}

func (s *Store) dueChannels(ctx context.Context, now time.Time) ([]int64, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT channel_id`+oldestWaiting+` AND next_attempt_at <= ? ORDER BY id`, now.Unix())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func (s *Store) waiting(ctx context.Context, channelID int64) ([]Row, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT n.id, n.attempts, a.path, a.id, a.kind, n.change, n.stage, n.title, n.text, a.place, a.since, a.closed_at
		FROM notifications n JOIN alerts a ON a.id = n.alert_id
		WHERE n.channel_id = ? AND n.status = 'pending' ORDER BY n.id LIMIT ?`, channelID, maxBatch)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Row
	for rows.Next() {
		var r Row
		var since int64
		var closed sql.NullInt64
		if err := rows.Scan(&r.ID, &r.Attempts, &r.Path, &r.AlertID, &r.Kind, &r.Change, &r.Stage, &r.Title, &r.Text, &r.Where, &since, &closed); err != nil {
			return nil, err
		}
		r.Since = time.Unix(since, 0).UTC()
		if r.Change == changeEnded {
			r.EndedAt = timeOf(closed)
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// NextDue is when the next channel is due, or false when nothing waits.
func (s *Store) NextDue(ctx context.Context) (time.Time, bool, error) {
	var at sql.NullInt64
	if err := s.db.QueryRowContext(ctx, `SELECT MIN(next_attempt_at)`+oldestWaiting).Scan(&at); err != nil || !at.Valid {
		return time.Time{}, false, err
	}
	return time.Unix(at.Int64, 0), true, nil
}

func jsonIDs(ids []int64) string {
	b, _ := json.Marshal(ids)
	return string(b)
}

// MarkSent, MarkFailed and Retry store how one attempt ended. Rows that went
// with their channel meanwhile are no error.
func (s *Store) MarkSent(ctx context.Context, ids []int64, now time.Time) error {
	return finish(ctx, s.db, ids, statusSent, "", now)
}

func (s *Store) MarkFailed(ctx context.Context, ids []int64, msg string, now time.Time) error {
	return finish(ctx, s.db, ids, statusFailed, msg, now)
}

func finish(ctx context.Context, q querier, ids []int64, status, msg string, now time.Time) error {
	_, err := q.ExecContext(ctx, `UPDATE notifications SET status = ?, attempts = attempts + 1, error = ?, finished_at = ?
		WHERE status = 'pending' AND id IN (SELECT value FROM json_each(?))`, status, msg, now.Unix(), jsonIDs(ids))
	return err
}

// Retry leaves rows waiting until at.
func (s *Store) Retry(ctx context.Context, ids []int64, at time.Time, msg string) error {
	// Rounded up: a service that said how long to wait means at least that.
	_, err := s.db.ExecContext(ctx, `UPDATE notifications SET attempts = attempts + 1, error = ?, next_attempt_at = ?
		WHERE status = 'pending' AND id IN (SELECT value FROM json_each(?))`, msg, at.Add(time.Second-1).Unix(), jsonIDs(ids))
	return err
}

// Requeue makes a repaired channel's rows due now, with every retry before
// them, and answers how many: those that wait, however long they still had to,
// and the failed ones whose Alert is still open.
func (s *Store) Requeue(ctx context.Context, channelID int64, now time.Time) (int, error) {
	res, err := s.db.ExecContext(ctx, `UPDATE notifications
		SET status = 'pending', attempts = 0, error = '', next_attempt_at = ?, finished_at = NULL
		WHERE channel_id = ? AND (status = 'pending' OR
			(status = 'failed' AND alert_id IN (SELECT id FROM alerts WHERE lasting = 1 AND closed_at IS NULL)))`,
		now.Unix(), channelID)
	if err != nil {
		return 0, err
	}
	n, err := res.RowsAffected()
	return int(n), err
}
