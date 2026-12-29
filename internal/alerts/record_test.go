package alerts

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"testing"
	"time"
)

type row struct {
	Channel             string
	Change, Stage, Text string
	Status              string
}

// rowsOf is every Notification, oldest first, by channel name.
func rowsOf(t *testing.T, db *sql.DB) []row {
	t.Helper()
	rows, err := db.Query(`SELECT c.name, n.change, n.stage, n.text, n.status FROM notifications n
		JOIN notification_channels c ON c.id = n.channel_id ORDER BY n.id`)
	must(t, err)
	defer rows.Close()
	out := []row{}
	for rows.Next() {
		var r row
		must(t, rows.Scan(&r.Channel, &r.Change, &r.Stage, &r.Text, &r.Status))
		out = append(out, r)
	}
	must(t, rows.Err())
	return out
}

func count(t *testing.T, db *sql.DB, query string, args ...any) int {
	t.Helper()
	var n int
	must(t, db.QueryRow(query, args...).Scan(&n))
	return n
}

func raise(t *testing.T, s *Store, e Event) int64 {
	t.Helper()
	var id int64
	must(t, s.InTx(context.Background(), func(tx *sql.Tx) (err error) {
		id, err = s.Raise(context.Background(), tx, e, t0)
		return err
	}))
	return id
}

func TestRaiseQueuesOneRowPerChannelWithTheKind(t *testing.T) {
	ctx, db := context.Background(), openDB(t)
	s := NewStore(db)
	raise(t, s, DiskHigh(90, 1, t0))
	if got := rowsOf(t, db); len(got) != 0 || count(t, db, `SELECT COUNT(*) FROM alerts`) != 1 {
		t.Fatalf("without a channel: rows %v, want an Alert and no Notification", got)
	}
	addChannel(t, s, "a")
	b := addChannel(t, s, "b")
	addChannel(t, s, "c")
	must(t, s.SetKind(ctx, b.ID, KindServiceDown, false, t0))
	raise(t, s, ServiceDown(shop, "web", "Stopped", t0))
	want := []row{{"a", "opened", "", "Stopped", "pending"}, {"c", "opened", "", "Stopped", "pending"}}
	if got := rowsOf(t, db); !slices.Equal(got, want) {
		t.Fatalf("rows = %v, want %v", got, want)
	}
}

func TestRaiseRefusesASecondOpenAlert(t *testing.T) {
	ctx, db := context.Background(), openDB(t)
	s := NewStore(db)
	addChannel(t, s, "a")
	e := ServiceDown(shop, "web", "Stopped", t0)
	id := raise(t, s, e)
	err := s.InTx(ctx, func(tx *sql.Tx) error { _, err := s.Raise(ctx, tx, e, t0); return err })
	if !errors.Is(err, ErrAlreadyOpen) || len(rowsOf(t, db)) != 1 {
		t.Fatalf("second raise: %v, rows %v", err, rowsOf(t, db))
	}
	must(t, s.End(ctx, id, "Service back: web", "Down for 1 minute", t0.Add(time.Minute)))
	raise(t, s, e)
	// One-off Alerts never collide.
	raise(t, s, DeploymentFailed(shop, 1, "build", "", t0))
	raise(t, s, DeploymentFailed(shop, 1, "build", "", t0))
}

func TestEndGoesToThoseWhoWereTold(t *testing.T) {
	ctx, db := context.Background(), openDB(t)
	s := NewStore(db)
	sent, waiting, unticked := addChannel(t, s, "sent"), addChannel(t, s, "waiting"), addChannel(t, s, "unticked")
	failed, late := addChannel(t, s, "failed"), addChannel(t, s, "late tick")
	must(t, s.SetKind(ctx, late.ID, KindServiceDown, false, t0))
	id := raise(t, s, ServiceDown(shop, "web", "Stopped", t0))
	for ch, status := range map[int64]string{sent.ID: "sent", unticked.ID: "sent", failed.ID: "failed"} {
		_, err := db.Exec(`UPDATE notifications SET status = ? WHERE channel_id = ?`, status, ch)
		must(t, err)
	}
	must(t, s.SetKind(ctx, unticked.ID, KindServiceDown, false, t0))
	must(t, s.SetKind(ctx, late.ID, KindServiceDown, true, t0))
	addChannel(t, s, "new")
	must(t, s.End(ctx, id, "Service back: web", "Down for 5 minutes", t0.Add(5*time.Minute)))
	var told []string
	for _, r := range rowsOf(t, db) {
		if r.Change == "ended" {
			told = append(told, r.Channel)
			if r.Text != "Down for 5 minutes" || r.Status != "pending" {
				t.Errorf("row = %+v", r)
			}
		}
	}
	slices.Sort(told)
	if !slices.Equal(told, []string{"sent", "unticked", "waiting"}) {
		t.Fatalf("told = %v; %d must hear nothing", told, waiting.ID)
	}
	open, err := s.OpenAlerts(ctx)
	must(t, err)
	if len(open) != 0 || count(t, db, `SELECT COUNT(*) FROM alerts WHERE close_reason = 'ended' AND closed_at = ?`, t0.Add(5*time.Minute).Unix()) != 1 {
		t.Fatalf("open = %v", open)
	}
}

func TestDropAndCorrectSendNothing(t *testing.T) {
	ctx, db := context.Background(), openDB(t)
	s := NewStore(db)
	addChannel(t, s, "a")
	id := raise(t, s, ServiceDown(shop, "web", "Stopped", t0))
	must(t, s.Correct(ctx, id, "", "Its health check is failing"))
	open, err := s.OpenAlerts(ctx)
	must(t, err)
	want := Alert{ID: id, Event: ServiceDown(shop, "web", "Its health check is failing", t0), Lasting: true, OpenedAt: t0}
	if len(open) != 1 || open[0] != want {
		t.Fatalf("open = %+v\nwant %+v", open, want)
	}
	must(t, s.Drop(ctx, id, "stopped", t0))
	if got := rowsOf(t, db); len(got) != 1 {
		t.Fatalf("rows = %v, want only the opening", got)
	}
	if count(t, db, `SELECT COUNT(*) FROM alerts WHERE close_reason = 'stopped'`) != 1 {
		t.Fatal("the Alert is not closed as stopped")
	}
	if err := s.Drop(ctx, id, "stopped", t0); !errors.Is(err, ErrNotFound) {
		t.Fatalf("dropping a closed Alert: %v", err)
	}
}

func TestWorsenSendsStage(t *testing.T) {
	ctx, db := context.Background(), openDB(t)
	s := NewStore(db)
	addChannel(t, s, "a")
	at := t0.Add(6 * 24 * time.Hour)
	id := raise(t, s, CertificateExpiring(4, "shop", "30d", at, t0))
	must(t, s.Worsen(ctx, id, CertificateExpiring(4, "shop", "7d", at, t0), t0))
	want := []row{{"a", "opened", "30d", "Expires on 5 Jan 2027", "pending"}, {"a", "stage", "7d", "Expires on 5 Jan 2027", "pending"}}
	if got := rowsOf(t, db); !slices.Equal(got, want) {
		t.Fatalf("rows = %v, want %v", got, want)
	}
	open, err := s.OpenAlerts(ctx)
	must(t, err)
	if len(open) != 1 || open[0].Stage != "7d" {
		t.Fatalf("open = %+v", open)
	}
}

func TestPruneKeepsOpenAlerts(t *testing.T) {
	ctx, db := context.Background(), openDB(t)
	s := NewStore(db)
	addChannel(t, s, "a")
	raise(t, s, DeploymentFailed(shop, 1, "build", "", t0))
	closed := raise(t, s, ServiceDown(shop, "web", "x", t0))
	raise(t, s, DiskHigh(90, 1, t0))
	must(t, s.End(ctx, closed, "t", "x", t0.Add(24*time.Hour)))
	must(t, s.Prune(ctx, t0.Add(30*24*time.Hour-time.Second)))
	if n := count(t, db, `SELECT COUNT(*) FROM alerts`); n != 3 {
		t.Fatalf("before 30 days: %d Alerts, want 3", n)
	}
	must(t, s.Prune(ctx, t0.Add(30*24*time.Hour+time.Second)))
	if n := count(t, db, `SELECT COUNT(*) FROM alerts WHERE kind = 'deployment_failed'`); n != 0 {
		t.Fatal("the one-off Alert is still there")
	}
	must(t, s.Prune(ctx, t0.Add(32*24*time.Hour)))
	if n := count(t, db, `SELECT COUNT(*) FROM alerts`); n != 1 {
		t.Fatalf("%d Alerts left, want the open one", n)
	}
	if n := count(t, db, `SELECT COUNT(*) FROM notifications`); n != 1 {
		t.Fatalf("%d Notifications left, want 1", n)
	}
}

func TestClearCopied(t *testing.T) {
	ctx, db := context.Background(), openDB(t)
	s := NewStore(db)
	addChannel(t, s, "a")
	raise(t, s, ServiceDown(shop, "web", "x", t0))
	_, err := db.Exec(`UPDATE notifications SET status = 'sent'`)
	must(t, err)
	raise(t, s, DiskHigh(90, 1, t0))
	must(t, s.ClearCopied(ctx, t0))
	if got := rowsOf(t, db); len(got) != 1 || got[0].Status != "sent" {
		t.Fatalf("rows = %v, want only the sent one", got)
	}
	if n := count(t, db, `SELECT COUNT(*) FROM alerts WHERE close_reason = 'migrated' AND closed_at IS NOT NULL`); n != 2 {
		t.Fatalf("%d Alerts closed as migrated, want 2", n)
	}
	if channels, err := s.Channels(ctx); err != nil || len(channels) != 1 {
		t.Fatalf("channels = %v, %v: they move with the database", channels, err)
	}
}

func TestComposeRef(t *testing.T) {
	ctx, db := context.Background(), openDB(t)
	_, err := db.Exec(`
INSERT INTO projects (id, name, created_at, updated_at) VALUES (1, 'my-saas', 1, 1);
INSERT INTO environments (id, project_id, name, created_at) VALUES (2, 1, 'production', 1);
INSERT INTO composes (id, environment_id, name, yaml_content, created_at, updated_at) VALUES (3, 2, 'shop', '', 1, 1);`)
	must(t, err)
	got, err := NewStore(db).ComposeRef(ctx, 3)
	if err != nil || got != shop {
		t.Fatalf("ref = %+v, %v", got, err)
	}
	if _, err := NewStore(db).ComposeRef(ctx, 9); !errors.Is(err, ErrNotFound) {
		t.Fatalf("a deleted Compose: %v", err)
	}
}

func newService(db *sql.DB, locked func() (bool, error)) *Service {
	return New(Deps{Store: NewStore(db), PanelURL: "https://panel.example.com", Now: func() time.Time { return t0 },
		MigrationLocked: func(context.Context) (bool, error) { return locked() }})
}

func TestHeldReportsNothing(t *testing.T) {
	ctx, db := context.Background(), openDB(t)
	var locked bool
	var lockErr error
	s := newService(db, func() (bool, error) { return locked, lockErr })
	for _, c := range []struct {
		locked bool
		err    error
	}{{true, nil}, {false, fmt.Errorf("unreadable")}} {
		locked, lockErr = c.locked, c.err
		if !s.Held(ctx) {
			t.Errorf("locked %v, err %v: not held", c.locked, c.err)
		}
		s.Report(ctx, DeploymentFailed(shop, 1, "build", "", t0))
		s.PanelVersion(ctx, "0.10.0")
		if n := count(t, db, `SELECT COUNT(*) FROM alerts`); n != 0 {
			t.Errorf("%d Alerts under the lock", n)
		}
	}
	if n := count(t, db, `SELECT COUNT(*) FROM notification_state WHERE panel_version_reported = ''`); n != 1 {
		t.Error("the version was marked as reported under the lock")
	}
	locked, lockErr = false, nil
	s.Report(ctx, DeploymentFailed(shop, 1, "build", "", t0))
	if n := count(t, db, `SELECT COUNT(*) FROM alerts`); n != 1 {
		t.Errorf("%d Alerts after the lock, want 1", n)
	}
}

func TestPanelVersionOncePerVersion(t *testing.T) {
	ctx, db := context.Background(), openDB(t)
	s := newService(db, func() (bool, error) { return false, nil })
	for _, v := range []string{"0.10.0", "0.10.0", "0.11.0", "0.11.0"} {
		s.PanelVersion(ctx, v)
	}
	if n := count(t, db, `SELECT COUNT(*) FROM alerts WHERE kind = 'panel_update'`); n != 2 {
		t.Fatalf("%d Alerts, want one per version", n)
	}
}

func TestCriticalCVEsUsesTheCallersTransaction(t *testing.T) {
	ctx, db := context.Background(), openDB(t)
	s := newService(db, func() (bool, error) { return false, nil })
	boom := errors.New("boom")
	err := s.d.Store.InTx(ctx, func(tx *sql.Tx) error {
		if err := s.CriticalCVEs(ctx, tx, []string{"CVE-1"}, []string{"web:1"}); err != nil {
			return err
		}
		return boom
	})
	if !errors.Is(err, boom) || count(t, db, `SELECT COUNT(*) FROM alerts`) != 0 {
		t.Fatalf("err = %v: the Alert outlived the caller's rollback", err)
	}
}

func TestRaiseWakesTheSender(t *testing.T) {
	ctx, db := context.Background(), openDB(t)
	s := newService(db, func() (bool, error) { return false, nil })
	addChannel(t, s.d.Store, "a")
	must(t, s.Raise(ctx, DiskHigh(90, 1, t0)))
	select {
	case <-s.wake:
	default:
		t.Fatal("the sender was not woken")
	}
}
