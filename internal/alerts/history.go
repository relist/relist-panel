package alerts

import (
	"context"
	"database/sql"
	"time"
)

// Page asks for Alerts, newest first. Before is the ID of the last one of the
// page before, 0 for the first page.
type Page struct {
	Open          bool // only those whose problem is not over
	Before, Limit int64
}

// Told is one Notification of an Alert as the panel shows it.
type Told struct {
	ChannelID             int64
	ChannelName           string
	Change, Status, Error string
	CreatedAt             time.Time
	FinishedAt            *time.Time
}

// ToldAlert is an Alert with its Notifications, oldest first.
type ToldAlert struct {
	Alert
	Told []Told
}

// Alerts answers a page and whether there are more.
func (s *Store) Alerts(ctx context.Context, p Page) ([]ToldAlert, bool, error) {
	list, err := s.page(ctx, p)
	if err != nil {
		return nil, false, err
	}
	more := int64(len(list)) > p.Limit
	if more {
		list = list[:p.Limit]
	}
	byID := map[int64]*ToldAlert{}
	ids := make([]int64, len(list))
	for i := range list {
		ids[i] = list[i].ID
		byID[list[i].ID] = &list[i]
	}
	rows, err := s.db.QueryContext(ctx, `SELECT n.alert_id, c.id, c.name, n.change, n.status, n.error, n.created_at, n.finished_at
		FROM notifications n JOIN notification_channels c ON c.id = n.channel_id
		WHERE n.alert_id IN (SELECT value FROM json_each(?)) ORDER BY n.id`, jsonIDs(ids))
	if err != nil {
		return nil, false, err
	}
	defer rows.Close()
	for rows.Next() {
		var t Told
		var alertID, created int64
		var finished sql.NullInt64
		if err := rows.Scan(&alertID, &t.ChannelID, &t.ChannelName, &t.Change, &t.Status, &t.Error, &created, &finished); err != nil {
			return nil, false, err
		}
		t.CreatedAt, t.FinishedAt = time.Unix(created, 0).UTC(), timeOf(finished)
		byID[alertID].Told = append(byID[alertID].Told, t)
	}
	return list, more, rows.Err()
}

// page reads one Alert more than p asks for.
func (s *Store) page(ctx context.Context, p Page) ([]ToldAlert, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+alertColumns+` FROM alerts
		WHERE (? = 0 OR id < ?) AND (NOT ? OR (lasting = 1 AND closed_at IS NULL)) ORDER BY id DESC LIMIT ?`,
		p.Before, p.Before, p.Open, p.Limit+1)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []ToldAlert
	for rows.Next() {
		a, err := scanAlert(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, ToldAlert{Alert: a})
	}
	return out, rows.Err()
}

// OpenCount is how many problems are not over.
func (s *Store) OpenCount(ctx context.Context) (int, error) {
	var n int
	err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM alerts WHERE lasting = 1 AND closed_at IS NULL`).Scan(&n)
	return n, err
}
