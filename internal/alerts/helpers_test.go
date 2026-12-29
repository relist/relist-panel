package alerts

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"relist-panel/internal/database"
)

var t0 = time.Date(2026, 12, 30, 14, 2, 0, 0, time.UTC)

// migrated is one empty, migrated database file: running every migration for
// each test took most of their time.
var migrated = sync.OnceValues(func() ([]byte, error) {
	dir, err := os.MkdirTemp("", "alerts")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dir)
	path := filepath.Join(dir, "panel.db")
	db, err := database.OpenAndMigrate(path)
	if err != nil {
		return nil, err
	}
	if _, err := db.Exec(`PRAGMA wal_checkpoint(TRUNCATE)`); err != nil {
		return nil, err
	}
	if err := db.Close(); err != nil {
		return nil, err
	}
	return os.ReadFile(path)
})

func openDB(t *testing.T) *sql.DB {
	t.Helper()
	empty, err := migrated()
	must(t, err)
	path := filepath.Join(t.TempDir(), "panel.db")
	must(t, os.WriteFile(path, empty, 0o600))
	db, err := database.OpenAndMigrate(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return db
}

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func addChannel(t *testing.T, s *Store, name string) Channel {
	t.Helper()
	c, err := s.CreateChannel(context.Background(), Channel{Name: name, Type: TypeWebhook, Host: "hook.example", Secret: "https://hook.example/" + name}, t0)
	must(t, err)
	return c
}
