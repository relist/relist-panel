package panelsettings

import (
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"testing"

	"relist-panel/internal/database"
)

func openDB(t *testing.T) *sql.DB {
	t.Helper()
	db, err := database.OpenAndMigrate(filepath.Join(t.TempDir(), "panel.db"))
	if err != nil {
		t.Fatalf("OpenAndMigrate: %v", err)
	}
	t.Cleanup(func() { db.Close() })
	return db
}

func TestBootSplashDefaultsToPlain(t *testing.T) {
	got, err := NewStore(openDB(t)).BootSplash(context.Background())
	if err != nil || got != BootSplashPlain {
		t.Fatalf("BootSplash = %q, %v; want plain", got, err)
	}
}

func TestSetBootSplashRoundTrips(t *testing.T) {
	ctx := context.Background()
	s := NewStore(openDB(t))
	if err := s.SetBootSplash(ctx, BootSplashRelistChan); err != nil {
		t.Fatalf("SetBootSplash: %v", err)
	}
	if got, err := s.BootSplash(ctx); err != nil || got != BootSplashRelistChan {
		t.Fatalf("BootSplash = %q, %v; want relist-chan", got, err)
	}
}

func TestSetBootSplashRejectsUnknown(t *testing.T) {
	ctx := context.Background()
	s := NewStore(openDB(t))
	if err := s.SetBootSplash(ctx, "anime"); !errors.Is(err, ErrInvalidBootSplash) {
		t.Fatalf("SetBootSplash(anime) = %v; want ErrInvalidBootSplash", err)
	}
	if got, _ := s.BootSplash(ctx); got != BootSplashPlain {
		t.Fatalf("BootSplash = %q after rejected set; want plain", got)
	}
}
