package databases

import (
	"context"
	"errors"
	"fmt"
	"log"
	"strings"

	"relist-panel/internal/safely"
)

// ScheduleCause is why a scheduled Backup run failed.
type ScheduleCause int

const (
	CauseFailed    ScheduleCause = iota // Backups or their copies failed
	CauseSkipped                        // the Database was not running, and should have been
	CausePanicked                       // the panel's own fault
	CauseRestarted                      // the panel stopped during the run
)

// ScheduleFailure is one scheduled Backup run that did not do all it should.
type ScheduleFailure struct {
	DatabaseID int64
	Database   string
	Cause      ScheduleCause
	// Failed of Total databases got no Backup; Total is 0 when the run failed
	// before it knew them. Copies is how many copies to Destination failed.
	Failed, Total, Copies int
	Destination           string
	// Err is the first failure in the engine's or the destination's own words.
	Err string
}

// fail keeps the first failure's own words.
func (f *ScheduleFailure) fail(msg string) {
	if f.Err == "" {
		f.Err = msg
	}
}

// Text says what happened in the panel's words, without Err.
func (f ScheduleFailure) Text() string {
	switch f.Cause {
	case CauseSkipped:
		return "Skipped: the Database was not running"
	case CausePanicked:
		return "The run stopped on an internal error"
	case CauseRestarted:
		return "The panel stopped during the run"
	}
	if f.Total == 0 {
		return "No Backup was made"
	}
	var parts []string
	if f.Failed > 0 {
		parts = append(parts, fmt.Sprintf("%d of %d databases failed", f.Failed, f.Total))
	}
	if f.Copies > 0 {
		copies := "copies"
		if f.Copies == 1 {
			copies = "copy"
		}
		parts = append(parts, fmt.Sprintf("%d %s to %s failed", f.Copies, copies, f.Destination))
	}
	return strings.Join(parts, "; ")
}

// reportSchedule tells OnScheduleFailed of f. It fills in the Database's name;
// a Database that was deleted meanwhile reports nothing.
func (s *Service) reportSchedule(ctx context.Context, f ScheduleFailure) {
	if s.d.OnScheduleFailed == nil {
		return
	}
	safely.Do("report a failed scheduled backup", func() {
		d, err := s.d.Store.Get(ctx, f.DatabaseID)
		if err != nil || d.DeletedAt != nil {
			if err != nil && !errors.Is(err, ErrNotFound) {
				log.Printf("databases: report the scheduled backup of database %d: %v", f.DatabaseID, err)
			}
			return
		}
		f.Database = d.Name
		s.d.OnScheduleFailed(ctx, f)
	})
}

// reportInterrupted reports the scheduled runs a restart cut off: one per
// Database, for the Backups that were being made and copied together.
func (s *Service) reportInterrupted(ctx context.Context, cut []Backup) {
	reported := map[int64]bool{}
	for _, b := range cut {
		if b.Trigger != TriggerScheduled || reported[b.DatabaseID] {
			continue
		}
		reported[b.DatabaseID] = true
		s.reportSchedule(ctx, ScheduleFailure{DatabaseID: b.DatabaseID, Cause: CauseRestarted})
	}
}
