package vulnscan

import (
	"context"
	"errors"
	"strings"
	"time"
)

// idleWait bounds how long an idle worker sleeps without a wake-up.
const idleWait = 30 * time.Second

// Run clears what a restart left, makes sure the Scanner is ready when
// scanning is on, and then works the queue one task at a time until ctx is
// done. Before each task it waits while the Deployment queue is busy.
func (s *Service) Run(ctx context.Context) {
	if err := s.d.Scanner.Cleanup(ctx); err != nil {
		logf("clean up after restart: %v", err)
	}
	if _, err := s.d.Store.Unstart(ctx); err != nil {
		logf("requeue interrupted scans: %v", err)
	}
	s.startup(ctx)
	// Everything scanned in one go is one report, made once the queue is
	// empty. The first covers what a restart cut off.
	unreported := true
	for ctx.Err() == nil {
		task, ok, err := s.d.Store.Next(ctx)
		if err != nil {
			logf("read the queue: %v", err)
			sleep(ctx, 5*time.Second)
			continue
		}
		if !ok {
			if unreported {
				unreported = !s.report(ctx)
			}
			select {
			case <-ctx.Done():
			case <-s.wake:
			case <-time.After(idleWait):
			}
			continue
		}
		if !s.claim(ctx) {
			return
		}
		if err := s.d.Store.Start(ctx, task.ID, s.d.Now()); err != nil {
			s.working.Store(false)
			logf("start task %d: %v", task.ID, err)
			sleep(ctx, 5*time.Second)
			continue
		}
		s.process(ctx, task)
		unreported = unreported || task.Kind == KindImage
		s.working.Store(false)
		if ctx.Err() != nil {
			// A shutdown interrupted the task: it stays started, so the next
			// start requeues it instead of recording a failure it did not have.
			return
		}
		if err := s.d.Store.Done(context.WithoutCancel(ctx), task.ID); err != nil {
			logf("finish task %d: %v", task.ID, err)
			sleep(ctx, 5*time.Second)
		}
	}
}

// claim waits while the Deployment queue is busy and then marks the worker as
// working. working is set before the gate is read: a caller that holds the
// queue and then calls WaitIdle either finds the gate busy here, or finds
// working set. It returns false when ctx ends.
func (s *Service) claim(ctx context.Context) bool {
	for ctx.Err() == nil {
		s.working.Store(true)
		if !s.d.Gate.Busy() {
			return true
		}
		s.working.Store(false)
		sleep(ctx, s.d.Tick)
	}
	return false
}

// WaitIdle returns once the worker is not on a task, or when ctx ends. With the
// Deployment queue held it stays idle, so this is the wait for the current scan.
func (s *Service) WaitIdle(ctx context.Context) error {
	for s.working.Load() {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(100 * time.Millisecond):
		}
	}
	return nil
}

func sleep(ctx context.Context, d time.Duration) {
	select {
	case <-ctx.Done():
	case <-time.After(d):
	}
}

// startup restores what a prune, a Migration or a release that bumped the
// default image took away: the Scanner image, and a DB to scan with.
func (s *Service) startup(ctx context.Context) {
	s.mu.Lock()
	defer s.mu.Unlock()
	st, err := s.d.Store.Settings(ctx)
	if err != nil || !st.Enabled {
		return
	}
	ref := st.EffectiveImage()
	if err := s.d.Scanner.EnsureImage(ctx, ref); err != nil {
		logf("prepare the scanner image %s: %v", ref, err)
		return
	}
	if ref != st.ActiveImage {
		if err := s.d.Store.SetActiveImage(ctx, ref); err != nil {
			logf("record the scanner image: %v", err)
			return
		}
		if st.ActiveImage != "" {
			if err := s.d.Scanner.RemoveImage(ctx, st.ActiveImage); err != nil {
				logf("remove the old scanner image %s: %v", st.ActiveImage, err)
			}
		}
		s.enqueueScanner(ctx, ref, ReasonSetup)
	}
	// Ask the cache itself: after a Migration, or a volume removed outside
	// the panel, db_version is recorded but the cache is empty.
	info, err := s.d.Scanner.DBInfo(ctx, ref)
	switch {
	case errors.Is(err, ErrNoDB):
		s.d.Store.Enqueue(ctx, KindDBUpdate, "", ReasonSetup, s.d.Now())
	case err != nil:
		logf("read the vulnerability DB: %v", err)
	case info.Version != st.DBVersion:
		s.d.Store.SetDB(ctx, info.Version, s.d.Now(), "")
	}
}

func (s *Service) process(ctx context.Context, task Task) {
	st, err := s.d.Store.Settings(ctx)
	if err != nil {
		logf("read settings: %v", err)
		return
	}
	if !st.Enabled {
		return
	}
	ref := st.EffectiveImage()
	switch task.Kind {
	case KindDBUpdate:
		s.updateDB(ctx, ref)
	case KindImage:
		s.scanImage(ctx, st, ref, task)
	}
}

func (s *Service) updateDB(ctx context.Context, ref string) {
	if err := s.d.Scanner.EnsureImage(ctx, ref); err != nil {
		s.d.Store.SetDB(ctx, "", s.d.Now(), err.Error())
		return
	}
	info, err := s.d.Scanner.UpdateDB(ctx, ref)
	if err != nil {
		if ctx.Err() == nil {
			s.d.Store.SetDB(ctx, "", s.d.Now(), err.Error())
		}
		return
	}
	if err := s.d.Store.SetDB(ctx, info.Version, s.d.Now(), ""); err != nil {
		logf("record the DB update: %v", err)
	}
}

func (s *Service) scanImage(ctx context.Context, st Settings, ref string, task Task) {
	bg := context.WithoutCancel(ctx)
	imageRef := s.displayRef(ctx, task.ImageID)
	dbVersion := st.DBVersion
	if dbVersion == "" {
		info, err := s.d.Scanner.DBInfo(ctx, ref)
		if err != nil {
			s.d.Store.RecordFailure(bg, task.ImageID, imageRef, err.Error(), s.d.Now())
			return
		}
		dbVersion = info.Version
		s.d.Store.SetDB(ctx, dbVersion, s.d.Now(), "")
	}
	if task.Reason != ReasonManual {
		version, errText, found, err := s.d.Store.ScanState(ctx, task.ImageID)
		if err == nil && found && errText == "" && version == dbVersion {
			return
		}
	}
	report, err := s.d.Scanner.Scan(ctx, ref, task.ImageID)
	if err != nil {
		if ctx.Err() == nil {
			s.d.Store.RecordFailure(bg, task.ImageID, imageRef, err.Error(), s.d.Now())
		}
		return
	}
	if err := s.d.Store.RecordScan(bg, task.ImageID, imageRef, report, dbVersion, s.d.Now()); err != nil {
		logf("record the scan of %s: %v", task.ImageID, err)
	}
}

// displayRef names an image by its tags, or by a short ID when it has none.
func (s *Service) displayRef(ctx context.Context, imageID string) string {
	if used, err := s.UsedImages(ctx); err == nil {
		for _, image := range used {
			if image.ImageID == imageID && len(image.Refs) > 0 {
				return strings.Join(image.Refs, ", ")
			}
		}
	}
	short := strings.TrimPrefix(imageID, "sha256:")
	return short[:min(12, len(short))]
}
