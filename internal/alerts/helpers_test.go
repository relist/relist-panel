package alerts

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"
	"time"

	"relist-panel/internal/database"
)

var t0 = time.Date(2026, 12, 30, 14, 2, 0, 0, time.UTC)

func openDB(t *testing.T) *sql.DB {
	t.Helper()
	db, err := database.OpenAndMigrate(filepath.Join(t.TempDir(), "panel.db"))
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
