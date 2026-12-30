package httpapi

import (
	"context"
	"database/sql"
	"errors"
	"math"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"relist-panel/internal/alerts"
	"relist-panel/internal/composes"
	"relist-panel/internal/database"
	"relist-panel/internal/databases"
	"relist-panel/internal/hostmetrics"
	"relist-panel/internal/watch"
)

func watchDB(t *testing.T, seed string) *sql.DB {
	t.Helper()
	db, err := database.OpenAndMigrate(filepath.Join(t.TempDir(), "panel.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	if _, err := db.Exec(seed); err != nil {
		t.Fatal(err)
	}
	return db
}

func TestWatcherReadsComposesByDeployIdentity(t *testing.T) {
	db := watchDB(t, `
INSERT INTO projects (id, name, description, created_at, updated_at) VALUES (1, 'My SaaS', '', 1, 1);
INSERT INTO environments (id, project_id, name, created_at) VALUES (2, 1, 'production', 1);
INSERT INTO composes (id, environment_id, name, yaml_content, project_slug, env_slug, identity_version, created_at, updated_at) VALUES
	(3, 2, 'Shop', '', 'my-saas', 'production', 0, 1, 1), (4, 2, 'Blog', '', 'my-saas', 'production', 1, 1, 1);
UPDATE projects SET name = 'Renamed' WHERE id = 1;`)
	got, err := watchedComposes(db)(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	ref := alerts.ComposeRef{ProjectID: 1, Project: "Renamed", EnvironmentID: 2, Environment: "production"}
	old, blog := ref, ref
	old.ComposeID, old.Compose = 3, "Shop"
	blog.ComposeID, blog.Compose = 4, "Blog"
	if want := []watch.Compose{{Ref: old, Identity: "my-saas-production-shop"}, {Ref: blog, Identity: "relist-c4"}}; !slices.Equal(got, want) {
		t.Fatalf("composes = %+v\nwant %+v", got, want)
	}
}

// Nothing limits the name of a Backup destination when it is made.
func TestBackupDestinationNameFitsAMessage(t *testing.T) {
	db := watchDB(t, ``)
	svc := alerts.New(alerts.Deps{Store: alerts.NewStore(db)})
	report := reportSchedule(svc)
	for _, tc := range []struct{ name, want string }{
		{"minio", "2 copies to minio failed"},
		{"off\r\nsite", "2 copies to off site failed"},
		{strings.Repeat("ก", 101), "2 copies to " + strings.Repeat("ก", 99) + "… failed"},
	} {
		report(t.Context(), databases.ScheduleFailure{DatabaseID: 4, Database: "Shop", Total: 2, Copies: 2, Destination: tc.name})
		var text string
		if err := db.QueryRow(`SELECT text FROM alerts ORDER BY id DESC LIMIT 1`).Scan(&text); err != nil || text != tc.want {
			t.Errorf("text = %q, %v, want %q", text, err, tc.want)
		}
	}
}

// The watcher runs every 30 seconds for good: it must not pull the private
// keys into memory each time. Without the columns, reading them would fail.
func TestCertificateQueryReadsNoKey(t *testing.T) {
	db := watchDB(t, `
INSERT INTO certificates (id, name, certificate_pem, private_key_pem, sans, issuer, not_after, created_at, updated_at) VALUES (5, 'example', 'x', 'x', '[]', '', 1800000000, 1, 1);
ALTER TABLE certificates DROP COLUMN private_key_pem;
ALTER TABLE certificates DROP COLUMN certificate_pem;`)
	got, err := watchedCertificates(db)(t.Context())
	if want := (watch.Certificate{ID: 5, Name: "example", NotAfter: time.Unix(1800000000, 0).UTC()}); err != nil || len(got) != 1 || got[0] != want {
		t.Fatalf("certificates = %+v, %v; want %+v", got, err, want)
	}
}

type samples []hostmetrics.HostSample

func (s samples) Window(n int) []hostmetrics.HostSample        { return s[max(len(s)-n, 0):] }
func (s samples) Sources() map[string]hostmetrics.SourceStatus { return nil }

func TestDiskIsTheNewestSample(t *testing.T) {
	at := time.Unix(1800000000, 0)
	disk, ok := newestDisk(samples{{At: at.Add(-10 * time.Second), DiskTotalBytes: 100, DiskFreeBytes: 90}, {At: at, DiskTotalBytes: 400, DiskFreeBytes: 100}})()
	if want := (watch.Disk{UsedPercent: 75, FreeBytes: 100, At: at}); !ok || disk != want {
		t.Errorf("disk = %+v %v, want %+v", disk, ok, want)
	}
	for name, s := range map[string]samples{
		"no sample yet":  nil,
		"no reading":     {{At: at, DiskTotalBytes: math.NaN(), DiskFreeBytes: math.NaN()}},
		"nothing at all": {{At: at}},
		"no free space":  {{At: at, DiskTotalBytes: 100, DiskFreeBytes: math.NaN()}},
	} {
		if disk, ok := newestDisk(s)(); ok {
			t.Errorf("%s: disk = %+v", name, disk)
		}
	}
	if _, ok := newestDisk(nil)(); ok {
		t.Error("a panel without metrics has a disk")
	}
}

type waiter struct {
	calls *[]string
	name  string
	err   error
}

func (w waiter) WaitIdle(context.Context) error {
	*w.calls = append(*w.calls, w.name)
	return w.err
}

func TestWaitAllWaitsForEach(t *testing.T) {
	var calls []string
	if err := (waitAll{waiter{&calls, "sender", nil}, waiter{&calls, "watcher", nil}}).WaitIdle(t.Context()); err != nil {
		t.Fatal(err)
	}
	err := waitAll{waiter{&calls, "stuck", context.DeadlineExceeded}, waiter{&calls, "never", nil}}.WaitIdle(t.Context())
	if err != context.DeadlineExceeded || !slices.Equal(calls, []string{"sender", "watcher", "stuck"}) {
		t.Fatalf("calls = %v, %v", calls, err)
	}
}

type noContainers struct{ composes.ContainerEngine }

func (noContainers) WatchedContainers(context.Context, func(string) bool) ([]watch.Container, error) {
	return nil, nil
}

func TestWatcherLooksAwayUnderALock(t *testing.T) {
	for _, tc := range []struct {
		name                      string
		update, migration, unread bool
		want                      int
	}{
		{"no lock", false, false, false, 1},
		{"a Panel update", true, false, false, 0},
		{"a Migration", false, true, false, 0},
		{"a lock it cannot read", false, false, true, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			d := Deps{Engine: noContainers{}, DB: watchDB(t, `
INSERT INTO certificates (id, name, certificate_pem, private_key_pem, sans, issuer, not_after, created_at, updated_at) VALUES (5, 'example', 'x', 'x', '[]', '', 1, 1, 1);`)}
			update := func() bool { return tc.update }
			svc := newAlertService(d, func(context.Context) (bool, error) {
				if tc.unread {
					return false, errors.New("database is locked")
				}
				return tc.migration, nil
			}, update)
			newWatcher(d, svc, func(int64) bool { return false }, nil, update).Pass(t.Context())
			if open, err := svc.OpenAlerts(t.Context()); err != nil || len(open) != tc.want {
				t.Errorf("%d Alerts (%v), want %d", len(open), err, tc.want)
			}
		})
	}
	if newWatcher(Deps{}, nil, nil, nil, nil) != nil {
		t.Error("a panel without an Engine has a watcher")
	}
}
