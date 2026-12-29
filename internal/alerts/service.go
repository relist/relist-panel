package alerts

import (
	"context"
	"database/sql"
	"log"
	"sync/atomic"
	"time"

	"relist-panel/internal/safely"
)

// Deps is what a Service works with.
type Deps struct {
	Store  *Store
	Client Client
	// PanelURL is what links in messages start with, "" for no links.
	PanelURL string
	// MigrationLocked reports a server Migration's lock, Migrated included.
	// Nil means never locked.
	MigrationLocked func(ctx context.Context) (bool, error)
	// UpdateLocked reports a Panel update's lock. Nil means never locked.
	UpdateLocked func() bool
	Now          func() time.Time // nil means time.Now
}

// Service records Alerts and sends their Notifications.
type Service struct {
	d Deps
	// wake has room for one: a Notification was queued since the sender looked.
	wake chan struct{}
	// working counts what WaitIdle waits for.
	working atomic.Int32
	out     outbox
}

func New(d Deps) *Service {
	if d.Now == nil {
		d.Now = time.Now
	}
	if d.MigrationLocked == nil {
		d.MigrationLocked = func(context.Context) (bool, error) { return false, nil }
	}
	if d.UpdateLocked == nil {
		d.UpdateLocked = func() bool { return false }
	}
	return &Service{d: d, wake: make(chan struct{}, 1),
		out: outbox{free: map[int64]time.Time{}, unsaved: map[int64]func(context.Context) error{}}}
}

func (s *Service) wakeSender() {
	select {
	case s.wake <- struct{}{}:
	default:
	}
}

// Held reports whether producers must stay quiet: while a Migration lock is
// on, or cannot be read. Both hosts would announce the same things otherwise.
// Never call it with a transaction open.
func (s *Service) Held(ctx context.Context) bool {
	locked, err := s.d.MigrationLocked(ctx)
	return locked || err != nil
}

// Report records a one-off Alert for a producer, unless Held. What fails is
// logged and never reaches the producer.
func (s *Service) Report(ctx context.Context, e Event) {
	safely.Do("alerts: report", func() {
		if s.Held(ctx) {
			return
		}
		if err := s.Raise(ctx, e); err != nil {
			log.Printf("alerts: record %s: %v", e.Kind, err)
		}
	})
}

// PanelVersion reports that version can be installed, once per version.
func (s *Service) PanelVersion(ctx context.Context, version string) {
	safely.Do("alerts: panel version", func() {
		if s.Held(ctx) {
			return
		}
		now := s.d.Now()
		err := s.d.Store.InTx(ctx, func(tx *sql.Tx) error {
			isNew, err := newVersion(ctx, tx, version)
			if err != nil || !isNew {
				return err
			}
			_, err = s.d.Store.Raise(ctx, tx, PanelVersion(version, now), now)
			return err
		})
		if err != nil {
			log.Printf("alerts: record %s: %v", KindPanelUpdate, err)
			return
		}
		s.wakeSender()
	})
}

// CriticalCVEs reports cves found in images inside the caller's transaction,
// so they are marked as reported exactly when the Alert is recorded. The
// caller asks Held before it opens the transaction.
func (s *Service) CriticalCVEs(ctx context.Context, tx *sql.Tx, cves, images []string) error {
	now := s.d.Now()
	if _, err := s.d.Store.Raise(ctx, tx, Critical(cves, images, now), now); err != nil {
		return err
	}
	// The sender's read waits for the one database connection, so it comes
	// after the caller's commit.
	s.wakeSender()
	return nil
}

// Raise records e and wakes the sender.
func (s *Service) Raise(ctx context.Context, e Event) error {
	now := s.d.Now()
	err := s.d.Store.InTx(ctx, func(tx *sql.Tx) error {
		_, err := s.d.Store.Raise(ctx, tx, e, now)
		return err
	})
	return s.waking(err)
}

// Worsen, Correct, End, Drop and OpenAlerts are the Store's, for the watcher.
func (s *Service) Worsen(ctx context.Context, id int64, e Event) error {
	return s.waking(s.d.Store.Worsen(ctx, id, e, s.d.Now()))
}

func (s *Service) Correct(ctx context.Context, id int64, stage, text string) error {
	return s.d.Store.Correct(ctx, id, stage, text)
}

func (s *Service) End(ctx context.Context, id int64, title, text string) error {
	return s.waking(s.d.Store.End(ctx, id, title, text, s.d.Now()))
}

func (s *Service) Drop(ctx context.Context, id int64, reason string) error {
	return s.d.Store.Drop(ctx, id, reason, s.d.Now())
}

func (s *Service) OpenAlerts(ctx context.Context) ([]Alert, error) { return s.d.Store.OpenAlerts(ctx) }

func (s *Service) waking(err error) error {
	if err == nil {
		s.wakeSender()
	}
	return err
}
