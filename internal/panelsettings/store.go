// Package panelsettings keeps the settings that apply to the whole panel
// rather than to one User (ADR-0054): today, which look the first-paint boot
// splash has. Only an admin reads or changes them.
package panelsettings

import (
	"context"
	"database/sql"
	"errors"
)

// BootSplash is the look of the splash that covers the panel while it loads.
type BootSplash string

const (
	// BootSplashPlain is a spinner that shows only when loading is slow.
	BootSplashPlain BootSplash = "plain"
	// BootSplashRelistChan is the Relist-chan mascot, shown for at least 3 s.
	BootSplashRelistChan BootSplash = "relist-chan"
)

var ErrInvalidBootSplash = errors.New(`bootSplash must be "plain" or "relist-chan"`)

func (v BootSplash) valid() bool {
	return v == BootSplashPlain || v == BootSplashRelistChan
}

type Store struct{ db *sql.DB }

func NewStore(db *sql.DB) *Store { return &Store{db: db} }

func (s *Store) BootSplash(ctx context.Context) (BootSplash, error) {
	var v BootSplash
	err := s.db.QueryRowContext(ctx, `SELECT boot_splash FROM panel_settings WHERE id = 1`).Scan(&v)
	return v, err
}

func (s *Store) SetBootSplash(ctx context.Context, v BootSplash) error {
	if !v.valid() {
		return ErrInvalidBootSplash
	}
	_, err := s.db.ExecContext(ctx, `UPDATE panel_settings SET boot_splash = ? WHERE id = 1`, string(v))
	return err
}
