package databases

import "context"

// WatchedDatabase is what the watcher (package watch) needs to know about one
// Database. Busy means its Container may be missing or stopped for a good
// reason right now.
type WatchedDatabase struct {
	ID           int64
	Name         string
	Wanted, Busy bool
}

// Watched lists every Database that was not deleted. It reads nothing from
// Docker, and does not look at last_error: a refused drop leaves one on a
// Database that serves normally.
func (s *Service) Watched(ctx context.Context) ([]WatchedDatabase, error) {
	all, err := s.d.Store.List(ctx)
	if err != nil {
		return nil, err
	}
	// The panel brings them up one at a time and pulls missing images, so one
	// it has not come to yet can be missing for many minutes.
	bringingUp := s.holding.Load() || s.startingWanted.Load() > 0
	out := []WatchedDatabase{}
	for _, d := range all {
		if d.DeletedAt == nil {
			out = append(out, WatchedDatabase{ID: d.ID, Name: d.Name, Wanted: d.Desired == DesiredRunning, Busy: bringingUp || s.atWork(d.ID)})
		}
	}
	return out, nil
}

// atWork reports whether Database id is being created, has a job, or is locked
// by a start, a stop, a restart or a change of its settings.
func (s *Service) atWork(id int64) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.inflight[id] || s.jobs[id] != "" {
		return true
	}
	m := s.locks[id]
	if m == nil {
		return false
	}
	if !m.TryLock() {
		return true
	}
	m.Unlock()
	return false
}
