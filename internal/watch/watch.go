// Package watch looks at what must stay up and tells the Alerts when it does
// not: Services, Databases, the disk and the Certificates.
package watch

import (
	"context"
	"log"
	"sync/atomic"
	"time"

	"relist-panel/internal/alerts"
	"relist-panel/internal/safely"
)

// Docker lists the Containers of the Compose projects project accepts, and
// those of the Databases.
type Docker interface {
	WatchedContainers(ctx context.Context, project func(string) bool) ([]Container, error)
}

// Compose is a Compose and the project name its Containers carry.
type Compose struct {
	Ref      alerts.ComposeRef
	Identity string
}

// Database is a Database that was not deleted. Wanted means it should run;
// Busy, that a job or the panel itself is at work on it.
type Database struct {
	ID           int64
	Name         string
	Wanted, Busy bool
}

type Certificate struct {
	ID       int64
	Name     string
	NotAfter time.Time
}

// Disk is the newest sample of the panel's data filesystem.
type Disk struct {
	UsedPercent, FreeBytes float64
	At                     time.Time
}

// Recorder is what the watcher does with the Alerts (alerts.Service).
type Recorder interface {
	OpenAlerts(ctx context.Context) ([]alerts.Alert, error)
	Raise(ctx context.Context, e alerts.Event) error
	Worsen(ctx context.Context, id int64, e alerts.Event) error
	Correct(ctx context.Context, id int64, e alerts.Event) error
	End(ctx context.Context, id int64, title, text string) error
	Drop(ctx context.Context, id int64, reason string) error
}

type Deps struct {
	Docker    Docker
	Composes  func(ctx context.Context) ([]Compose, error)
	Deploying func(composeID int64) bool
	// Databases is nil on a panel without them.
	Databases    func(ctx context.Context) ([]Database, error)
	Disk         func() (Disk, bool)
	Certificates func(ctx context.Context) ([]Certificate, error)
	// Suspended is true while a Migration lock or the update lock is on.
	Suspended func(ctx context.Context) bool
	Alerts    Recorder
	Now       func() time.Time
}

const (
	interval = 30 * time.Second
	// holdFor is how long a problem, or its end, must last before anybody
	// hears of it. A pass may come a moment early.
	holdFor = 2*time.Minute - time.Second
	// dockerWait bounds reading Docker, so a daemon that hangs does not stop
	// the disk and the Certificates from being watched, or a Panel update.
	dockerWait = 20 * time.Second
	diskFresh  = time.Minute
	// The disk Alert opens at one mark and closes below the other, so a disk
	// that hovers does not open and close it all day.
	diskHigh, diskLow = 80, 75
)

// hold is since when every pass said the same of a subject.
type hold struct {
	verdict verdict
	since   time.Time
}

// Watcher makes a pass every 30 seconds. What it remembers between two passes
// is in memory only: a restarted panel starts its holds over.
type Watcher struct {
	d Deps
	// held is by subject. Every pass starts a new map, so the hold of what a
	// pass could not read, skipped or found unsettled starts over.
	held     map[string]hold
	restarts map[string]*restarts // by Container ID
	failing  map[string]string    // what could not be read, and the error logged
	working  atomic.Bool
}

func New(d Deps) *Watcher {
	if d.Now == nil {
		d.Now = time.Now
	}
	return &Watcher{d: d, failing: map[string]string{}}
}

// Run makes a pass now and then every 30 seconds, until ctx is done.
func (w *Watcher) Run(ctx context.Context) {
	tick := time.NewTicker(interval)
	defer tick.Stop()
	for ctx.Err() == nil {
		w.Pass(ctx)
		select {
		case <-ctx.Done():
		case <-tick.C:
		}
	}
}

// WaitIdle returns once no pass is running, or when ctx ends. After the update
// lock is on, the next pass sees it and does nothing.
func (w *Watcher) WaitIdle(ctx context.Context) error {
	for w.working.Load() {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(100 * time.Millisecond):
		}
	}
	return nil
}

// Pass looks at everything once.
func (w *Watcher) Pass(ctx context.Context) {
	w.working.Store(true) // before Suspended is read, see WaitIdle
	defer w.working.Store(false)
	safely.Do("watch: pass", func() {
		p := &pass{Watcher: w, now: w.d.Now(), before: w.held, open: map[string]alerts.Alert{}}
		w.held = map[string]hold{}
		if w.d.Suspended(ctx) {
			w.restarts = nil
			return
		}
		open, err := w.d.Alerts.OpenAlerts(ctx)
		if w.failed(ctx, "the open Alerts", err) {
			return
		}
		for _, a := range open {
			p.open[a.Subject] = a
		}
		p.disk(ctx)
		p.certificates(ctx)
		p.containers(ctx)
	})
}

// failed logs that what could not be read, once until it can be or the error
// changes: a pass comes every 30 seconds.
func (w *Watcher) failed(ctx context.Context, what string, err error) bool {
	if err == nil {
		delete(w.failing, what)
		return false
	}
	if ctx.Err() == nil && w.failing[what] != err.Error() {
		w.failing[what] = err.Error()
		log.Printf("watch: read %s: %v", what, err)
	}
	return true
}

type pass struct {
	*Watcher
	now    time.Time
	before map[string]hold
	open   map[string]alerts.Alert // by subject
}

// wrote logs a change of an Alert that failed. The next pass tries it again,
// because it compares with the stored Alerts.
func (p *pass) wrote(ctx context.Context, subject string, err error) {
	if err != nil && ctx.Err() == nil {
		log.Printf("watch: record %s: %v", subject, err)
	}
}

// settle takes in what this pass says of a subject. A problem opens an Alert,
// and its end closes it, once every pass said so for holdFor. event describes
// the problem.
func (p *pass) settle(ctx context.Context, subject string, v verdict, event func(since time.Time) alerts.Event) {
	if v == neither {
		return
	}
	h, ok := p.before[subject]
	if !ok || h.verdict != v {
		h = hold{v, p.now}
	}
	p.held[subject] = h
	alert, isOpen := p.open[subject]
	long := p.now.Sub(h.since) >= holdFor
	switch {
	case v == down && isOpen:
		p.correct(ctx, alert, event(alert.Since))
	case v == down && long:
		p.wrote(ctx, subject, p.d.Alerts.Raise(ctx, event(h.since)))
	case v == fine && isOpen && long:
		title, text := alerts.Over(alert, h.since)
		p.wrote(ctx, subject, p.d.Alerts.End(ctx, alert.ID, title, text))
	}
}

// correct makes an open Alert say what e says, and tells nobody.
func (p *pass) correct(ctx context.Context, a alerts.Alert, e alerts.Event) {
	if a.Stage != e.Stage || a.Title != e.Title || a.Text != e.Text {
		p.wrote(ctx, a.Subject, p.d.Alerts.Correct(ctx, a.ID, e))
	}
}

func (p *pass) disk(ctx context.Context) {
	disk, ok := p.d.Disk()
	if !ok || p.now.Sub(disk.At) > diskFresh {
		return
	}
	limit := float64(diskHigh)
	if _, isOpen := p.open[alerts.DiskSubject]; isOpen {
		limit = diskLow
	}
	v := fine
	if disk.UsedPercent >= limit {
		v = down
	}
	p.settle(ctx, alerts.DiskSubject, v, func(since time.Time) alerts.Event {
		return alerts.DiskHigh(disk.UsedPercent, disk.FreeBytes, since)
	})
}

// stages orders the stages of a certificate_expiring Alert; "" is one with
// time left.
var stages = map[string]int{"": 0, alerts.Stage30Days: 1, alerts.Stage7Days: 2, alerts.StageExpired: 3}

func stageOf(left time.Duration) string {
	const day = 24 * time.Hour
	switch {
	case left <= 0:
		return alerts.StageExpired
	case left < 7*day:
		return alerts.Stage7Days
	case left < 30*day:
		return alerts.Stage30Days
	}
	return ""
}

func (p *pass) certificates(ctx context.Context) {
	certs, err := p.d.Certificates(ctx)
	if p.failed(ctx, "the Certificates", err) {
		return
	}
	known := map[string]bool{}
	for _, c := range certs {
		subject := alerts.CertificateSubject(c.ID)
		known[subject] = true
		alert, isOpen := p.open[subject]
		stage := stageOf(c.NotAfter.Sub(p.now))
		e := alerts.CertificateExpiring(c.ID, c.Name, stage, c.NotAfter, p.now)
		switch {
		case !isOpen && stage == "":
		case !isOpen:
			p.wrote(ctx, subject, p.d.Alerts.Raise(ctx, e))
		case stage == "":
			title, text := alerts.Renewed(alert, c.NotAfter)
			p.wrote(ctx, subject, p.d.Alerts.End(ctx, alert.ID, title, text))
		case stages[stage] > stages[alert.Stage]:
			p.wrote(ctx, subject, p.d.Alerts.Worsen(ctx, alert.ID, e))
		default: // replaced by one that does not last long either
			p.correct(ctx, alert, e)
		}
	}
	for subject, a := range p.open {
		if a.Kind == alerts.KindCertificateExpiring && !known[subject] {
			p.wrote(ctx, subject, p.d.Alerts.Drop(ctx, a.ID, "deleted"))
		}
	}
}
