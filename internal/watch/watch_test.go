package watch

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"relist-panel/internal/alerts"
)

var (
	shop    = alerts.ComposeRef{ProjectID: 1, Project: "My SaaS", EnvironmentID: 2, Environment: "production", ComposeID: 3, Compose: "shop"}
	errBoom = errors.New("boom")
)

// recorder keeps the open Alerts and what was done with them, one line each.
type recorder struct {
	open   []alerts.Alert
	lastID int64
	log    []string
	err    error // fails every write
}

func (r *recorder) OpenAlerts(context.Context) ([]alerts.Alert, error) {
	return slices.Clone(r.open), nil
}

func (r *recorder) did(format string, args ...any) error {
	if r.err == nil {
		r.log = append(r.log, fmt.Sprintf(format, args...))
	}
	return r.err
}

func (r *recorder) Raise(_ context.Context, e alerts.Event) error {
	for _, a := range r.open {
		if a.Subject == e.Subject {
			return alerts.ErrAlreadyOpen
		}
	}
	if err := r.did("raise %s | %s | since %s", e.Title, e.Text, e.Since.Sub(t0)); err != nil {
		return err
	}
	r.lastID++
	r.open = append(r.open, alerts.Alert{ID: r.lastID, Event: e, Lasting: true})
	return nil
}

func (r *recorder) change(what string, id int64, e alerts.Event) error {
	i := slices.IndexFunc(r.open, func(a alerts.Alert) bool { return a.ID == id })
	if err := r.did("%s %s | %s", what, e.Title, e.Text); err != nil {
		return err
	}
	r.open[i].Stage, r.open[i].Title, r.open[i].Text = e.Stage, e.Title, e.Text
	return nil
}

func (r *recorder) Worsen(_ context.Context, id int64, e alerts.Event) error {
	return r.change("worsen", id, e)
}
func (r *recorder) Correct(_ context.Context, id int64, e alerts.Event) error {
	return r.change("correct", id, e)
}

func (r *recorder) close(id int64) {
	r.open = slices.DeleteFunc(r.open, func(a alerts.Alert) bool { return a.ID == id })
}

func (r *recorder) End(_ context.Context, id int64, title, text string) error {
	if err := r.did("end %s | %s", title, text); err != nil {
		return err
	}
	r.close(id)
	return nil
}

func (r *recorder) Drop(_ context.Context, id int64, reason string) error {
	for _, a := range r.open {
		if a.ID == id {
			if err := r.did("drop %s %s", a.Subject, reason); err != nil {
				return err
			}
		}
	}
	r.close(id)
	return nil
}

// rig is a host with one Compose, "shop", whose Service "web" runs in one
// Container.
type rig struct {
	t          *testing.T
	rec        *recorder
	w          *Watcher
	now        time.Time
	containers []Container
	composes   []Compose
	databases  []Database
	certs      []Certificate
	disk       Disk
	deploying  map[int64]bool
	suspended  bool
	dockerErr  error
	hangs      bool   // Docker never answers
	reading    func() // runs while Docker is being read
}

func web(state string) Container {
	return Container{ID: "c1", Name: "shop-web-1", Project: "relist-c3", Service: "web", State: state}
}

func crashed() Container {
	c := web("exited")
	c.ExitCode = 1
	return c
}

func newRig(t *testing.T) *rig {
	r := &rig{t: t, rec: &recorder{}, now: t0, composes: []Compose{{Ref: shop, Identity: "relist-c3"}},
		containers: []Container{web("running")}, deploying: map[int64]bool{}}
	r.restart()
	return r
}

// restart is the panel starting again: its memory is gone, the Alerts stay.
func (r *rig) restart() {
	r.w = New(Deps{
		Docker:       r,
		Composes:     func(context.Context) ([]Compose, error) { return r.composes, nil },
		Deploying:    func(id int64) bool { return r.deploying[id] },
		Databases:    func(context.Context) ([]Database, error) { return r.databases, nil },
		Disk:         func() (Disk, bool) { return r.disk, !r.disk.At.IsZero() },
		Certificates: func(context.Context) ([]Certificate, error) { return r.certs, nil },
		Suspended:    func(context.Context) bool { return r.suspended },
		Alerts:       r.rec,
		Now:          func() time.Time { return r.now },
	})
}

func (r *rig) WatchedContainers(ctx context.Context, project func(string) bool) ([]Container, error) {
	if r.hangs {
		<-ctx.Done()
		return nil, ctx.Err()
	}
	if r.reading != nil {
		r.reading()
	}
	if r.dockerErr != nil {
		return nil, r.dockerErr
	}
	var out []Container
	for _, c := range r.containers {
		if c.DatabaseID != 0 || project(c.Project) {
			out = append(out, c)
		}
	}
	return out, nil
}

// pass runs n passes, the clock moving 30 seconds after each.
func (r *rig) pass(n int) {
	for range n {
		r.w.Pass(context.Background())
		r.now = r.now.Add(30 * time.Second)
	}
}

// did checks what was done with the Alerts since the last call.
func (r *rig) did(want ...string) {
	r.t.Helper()
	if !slices.Equal(r.rec.log, want) {
		r.t.Fatalf("at %v did\n  %s\nwant\n  %s", r.now.Sub(t0), strings.Join(r.rec.log, "\n  "), strings.Join(want, "\n  "))
	}
	r.rec.log = nil
}

// opened leaves an Alert open on Service web since 0:00, the clock at 2:30.
func (r *rig) opened() {
	r.t.Helper()
	r.containers = []Container{crashed()}
	r.pass(5)
	r.did("raise Service down: web | Stopped with exit code 1 | since 0s")
}

func TestOpensAfterTwoMinutes(t *testing.T) {
	r := newRig(t)
	r.pass(2)
	r.containers = []Container{crashed()}
	r.pass(4) // 1:00 to 2:30
	r.did()
	r.pass(1)
	r.did("raise Service down: web | Stopped with exit code 1 | since 1m0s")
	if got := r.rec.open[0].Event; got != alerts.ServiceDown(shop, "web", "Stopped with exit code 1", t0.Add(time.Minute)) {
		t.Errorf("event = %+v", got)
	}
	r.pass(20)
	r.did()
}

func TestClosesAfterTwoMinutes(t *testing.T) {
	r := newRig(t)
	r.opened()
	r.pass(5) // still down until 5:00
	r.containers = []Container{web("running")}
	r.pass(4)
	r.did()
	r.pass(1)
	r.did("end Service back: web | Down for 5 minutes")
	r.pass(5)
	r.did()
}

func TestShortBlipsAreNotTold(t *testing.T) {
	r := newRig(t)
	r.containers = []Container{crashed()}
	r.pass(4) // down for 90 seconds
	r.containers = []Container{web("running")}
	r.pass(1)
	r.containers = []Container{crashed()}
	r.pass(4)
	r.containers = []Container{web("paused")} // nor does this keep the count
	r.pass(1)
	r.containers = []Container{crashed()}
	r.pass(4)
	r.did()
	r.pass(1)
	r.did("raise Service down: web | Stopped with exit code 1 | since 5m0s")
	// Up for 90 seconds is not over either.
	r.containers = []Container{web("running")}
	r.pass(4)
	r.containers = []Container{crashed()}
	r.pass(1)
	r.containers = []Container{web("running")}
	r.pass(4)
	r.did()
}

func TestReasonChangeOnlyCorrects(t *testing.T) {
	r := newRig(t)
	r.opened()
	sick := web("running")
	sick.Health = "unhealthy"
	r.containers = []Container{sick}
	r.pass(3)
	r.did("correct Service down: web | Its health check is failing")
}

func TestSeveralContainers(t *testing.T) {
	r := newRig(t)
	second, third := web("running"), crashed()
	second.ID, second.Name = "c2", "shop-web-2"
	third.ID, third.Name = "c3", "shop-web-3"
	r.containers = []Container{third, web("running"), second}
	r.pass(5)
	r.did("raise Service down: web | 1 of 3 Containers: Stopped with exit code 1 | since 0s")
	// One that is not settled yet keeps it open.
	second.Health = "starting"
	r.containers = []Container{web("running"), second}
	r.pass(6)
	r.did()
	second.Health = ""
	r.containers = []Container{web("running"), second}
	r.pass(5)
	r.did("end Service back: web | Down for 5 minutes")
}

func TestStoppedFromThePanel(t *testing.T) {
	r := newRig(t)
	r.opened()
	r.containers = nil
	r.pass(2)
	r.did("drop service:3:web stopped")

	r = newRig(t)
	r.opened()
	r.composes = nil
	r.pass(2)
	r.did("drop service:3:web deleted")

	// A Container that went away between the list and its reading says nothing.
	r = newRig(t)
	r.opened()
	r.containers = []Container{web("")}
	r.pass(5)
	r.did()
}

func TestDeployingComposeIsSkipped(t *testing.T) {
	r := newRig(t)
	r.containers = []Container{crashed()}
	r.pass(3)
	r.deploying[3] = true
	r.pass(10)
	r.deploying[3] = false
	r.pass(4) // from 6:30: the hold started over
	r.did()
	r.pass(1)
	r.did("raise Service down: web | Stopped with exit code 1 | since 6m30s")

	r.deploying[3] = true
	r.containers = nil
	r.pass(10)
	r.did()

	// It ended while Docker was being read: that list may be from the middle
	// of it.
	r.reading = func() { r.deploying[3] = false }
	r.pass(1)
	r.did()
	r.containers = []Container{web("running")}
	r.pass(5)
	r.did("end Service back: web | Down for 8 minutes")
	// And one that started in between.
	r.containers = nil
	r.rec.open = []alerts.Alert{{ID: 9, Event: alerts.ServiceDown(shop, "web", "x", t0), Lasting: true}}
	r.reading = func() { r.deploying[3] = true }
	r.pass(1)
	r.did()
}

// A Container often fails a few times until what it needs is up.
func TestRestartsWhileLookingAwayDoNotCount(t *testing.T) {
	for name, look := range map[string]func(r *rig, away bool){
		"a Deployment": func(r *rig, away bool) { r.deploying[3] = away },
		"a lock":       func(r *rig, away bool) { r.suspended = away },
	} {
		t.Run(name, func(t *testing.T) {
			r := newRig(t)
			r.pass(1)
			look(r, true)
			c := web("running")
			c.RestartCount = 6
			r.containers = []Container{c}
			r.pass(1)
			look(r, false)
			r.pass(10)
			r.did()
		})
	}
}

func TestSuspendedPassDoesNothing(t *testing.T) {
	r := newRig(t)
	r.containers = []Container{crashed()}
	r.certs = []Certificate{{ID: 1, Name: "example", NotAfter: t0.Add(-time.Hour)}}
	r.disk = Disk{UsedPercent: 90, FreeBytes: 5 << 30, At: t0.Add(time.Hour)}
	r.suspended = true
	r.pass(10)
	r.did()
	r.suspended = false
	r.reading = func() { r.suspended = true } // the lock came on during the pass
	r.pass(1)
	r.did("raise Certificate expired: example | Expired on 1 Jul 2026 | since 5m0s")
	r.reading, r.suspended = nil, false
	r.pass(4) // from 5:30
	r.did("raise Disk almost full | 90% used, 5 GB free | since 5m0s")
	r.pass(1)
	r.did("raise Service down: web | Stopped with exit code 1 | since 5m30s")
	r.suspended = true
	r.containers, r.composes, r.certs = nil, nil, nil
	r.pass(10)
	r.did()
}

func TestDockerErrorIsNoReading(t *testing.T) {
	r := newRig(t)
	r.databases = []Database{{ID: 7, Name: "main", Wanted: true}} // its Container is missing
	r.containers = []Container{crashed()}
	r.pass(4)
	r.dockerErr = errBoom
	r.pass(10)
	r.did()
	r.dockerErr = nil
	r.pass(4)
	r.did()
	r.pass(1)
	r.did("raise Service down: web | Stopped with exit code 1 | since 7m0s", "raise Database down: main | Its container is missing | since 7m0s")
	r.dockerErr = errBoom
	r.containers, r.databases, r.composes = nil, nil, nil
	r.pass(10)
	r.did()
}

func TestDiskAlertOpensWhileDockerIsUnreadable(t *testing.T) {
	r := newRig(t)
	r.dockerErr = errBoom
	r.disk = Disk{UsedPercent: 97.6, FreeBytes: 1 << 29, At: t0.Add(time.Hour)}
	r.pass(5)
	r.did("raise Disk almost full | 97% used, less than 1 GB free | since 0s")
}

func TestRestartWithAnAlertOpen(t *testing.T) {
	r := newRig(t)
	r.opened()
	r.restart()
	r.pass(10)
	r.did()
	r.containers = []Container{web("running")}
	r.pass(2)
	r.restart()
	r.pass(4)
	r.did()
	r.pass(1)
	r.did("end Service back: web | Down for 8 minutes")
}

func TestDatabases(t *testing.T) {
	db := func(state string) Container {
		return Container{ID: "d7", Name: "relist-db-7", DatabaseID: 7, State: state, RestartPolicy: "unless-stopped"}
	}
	r := newRig(t)
	r.databases = []Database{{ID: 7, Name: "main", Wanted: true}}
	r.containers = []Container{db("exited")}
	r.pass(5)
	r.did("raise Database down: main | Stopped outside the panel | since 0s")
	r.containers = nil
	r.pass(1)
	r.did("correct Database down: main | Its container is missing")
	r.databases[0].Busy = true
	r.containers = []Container{db("running")}
	r.pass(10)
	r.did()
	r.databases[0].Busy = false
	r.pass(5)
	r.did("end Database back: main | Down for 8 minutes")

	down := func() *rig {
		r := newRig(t)
		r.databases = []Database{{ID: 7, Name: "main", Wanted: true}}
		r.pass(5)
		r.did("raise Database down: main | Its container is missing | since 0s")
		return r
	}
	r = down()
	r.databases[0].Wanted = false
	r.pass(2)
	r.did("drop database:7 stopped")
	r = down()
	r.databases = nil
	r.pass(2)
	r.did("drop database:7 deleted")

	// Being created, or stopped on purpose: nothing to say.
	r = newRig(t)
	r.databases = []Database{{ID: 7, Name: "main", Wanted: true, Busy: true}, {ID: 8, Name: "old"}}
	r.pass(10)
	r.did()
}

// What the panel starts or ends while Docker is being read can be missing from
// that list for a good reason.
func TestDatabaseThatChangesDuringTheReading(t *testing.T) {
	missing := Database{ID: 7, Name: "main", Wanted: true}
	busy, stopped := missing, missing
	busy.Busy, stopped.Wanted = true, false
	for name, change := range map[string][2]Database{
		"a job ended":   {busy, missing},
		"a job started": {missing, busy},
		"started":       {stopped, missing},
	} {
		t.Run(name, func(t *testing.T) {
			r := newRig(t)
			r.databases = []Database{missing}
			r.pass(4)
			r.databases = []Database{change[0]}
			r.reading = func() { r.databases = []Database{change[1]} }
			r.pass(1)
			r.reading, r.databases = nil, []Database{missing}
			r.pass(4)
			r.did()
			r.pass(1)
			r.did("raise Database down: main | Its container is missing | since 2m30s")
		})
	}
}

func TestDisk(t *testing.T) {
	r := newRig(t)
	at := func(percent float64) {
		r.disk = Disk{UsedPercent: percent, FreeBytes: 12 << 30, At: r.now.Add(time.Hour)}
	}
	at(79.9)
	r.pass(6)
	r.did()
	at(80)
	r.pass(5)
	r.did("raise Disk almost full | 80% used, 12 GB free | since 3m0s")
	at(76)
	r.pass(10)
	r.did("correct Disk almost full | 76% used, 12 GB free")
	at(74.9)
	r.pass(4)
	r.did()
	r.pass(1)
	r.did("end Disk has room again | Below 75% again after 7 minutes")

	// An old sample, or none, says nothing.
	r = newRig(t)
	r.disk = Disk{UsedPercent: 99, At: t0.Add(-61 * time.Second)}
	r.pass(10)
	r.disk = Disk{}
	r.pass(10)
	r.did()
}

func TestCertificates(t *testing.T) {
	const day = 24 * time.Hour
	r := newRig(t)
	expires := func(in time.Duration) {
		r.certs = []Certificate{{ID: 4, Name: "example.com", NotAfter: r.now.Add(in)}}
	}
	expires(31 * day)
	r.pass(1)
	r.did()
	r.now = r.now.Add(2 * day)
	r.pass(3)
	r.did("raise Certificate expiring: example.com | Expires on 1 Aug 2026 | since 48h0m30s")
	r.now = r.now.Add(23 * day)
	r.pass(3)
	r.did("worsen Certificate expiring: example.com | Expires on 1 Aug 2026")
	r.now = r.now.Add(6 * day)
	r.pass(3)
	r.did("worsen Certificate expired: example.com | Expired on 1 Aug 2026")
	// Replaced, but not for long: nobody is told.
	expires(20 * day)
	r.pass(3)
	r.did("correct Certificate expiring: example.com | Expires on 21 Aug 2026")
	if r.rec.open[0].Stage != alerts.Stage30Days {
		t.Fatalf("stage = %q", r.rec.open[0].Stage)
	}
	expires(90 * day)
	r.pass(3)
	r.did("end Certificate renewed: example.com | Renewed until 30 Oct 2026")

	expires(5 * day)
	r.pass(2)
	r.did("raise Certificate expiring: example.com | Expires on 6 Aug 2026 | since 744h8m0s")
	if r.rec.open[0].Stage != alerts.Stage7Days {
		t.Fatalf("stage = %q", r.rec.open[0].Stage)
	}
	r.certs = nil
	r.pass(2)
	r.did("drop certificate:4 deleted")
}

func TestPanicInAPassIsContained(t *testing.T) {
	r := newRig(t)
	r.containers = []Container{crashed()}
	r.pass(4)
	r.reading = func() { panic("boom") }
	r.pass(1)
	if err := r.w.WaitIdle(t.Context()); err != nil {
		t.Fatal(err)
	}
	r.reading = nil
	r.pass(4)
	r.did()
	r.pass(1)
	r.did("raise Service down: web | Stopped with exit code 1 | since 2m30s")
}

// A write that fails is tried again on the next pass.
func TestFailedWriteIsTriedAgain(t *testing.T) {
	r := newRig(t)
	r.containers = []Container{crashed()}
	r.rec.err = errBoom
	r.pass(6)
	r.rec.err = nil
	r.pass(1)
	r.did("raise Service down: web | Stopped with exit code 1 | since 0s")
	r.containers = []Container{web("running")}
	r.rec.err = errBoom
	r.pass(6)
	r.rec.err = nil
	r.pass(1)
	r.did("end Service back: web | Down for 3 minutes")
}

func TestRunPassesEvery30SecondsAndWaitIdleWaits(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		r := newRig(t)
		var reads atomic.Int32
		blocked := make(chan struct{})
		r.reading = func() {
			if reads.Add(1) == 3 {
				<-blocked
			}
		}
		ctx, cancel := context.WithCancel(context.Background())
		done := make(chan struct{})
		go func() { defer close(done); r.w.Run(ctx) }()
		synctest.Wait()
		if reads.Load() != 1 {
			t.Fatalf("%d passes at the start, want 1", reads.Load())
		}
		time.Sleep(time.Minute + time.Second)
		if reads.Load() != 3 {
			t.Fatalf("%d passes after a minute, want 3", reads.Load())
		}
		short, stop := context.WithTimeout(ctx, time.Second)
		if err := r.w.WaitIdle(short); err == nil {
			t.Error("idle during a pass")
		}
		stop()
		close(blocked)
		if err := r.w.WaitIdle(ctx); err != nil {
			t.Error(err)
		}
		cancel()
		<-done
	})
}

func TestHangingDockerIsGivenUp(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		r := newRig(t)
		r.hangs = true
		start := time.Now()
		r.pass(1)
		if took := time.Since(start); took < 5*time.Second || took >= 30*time.Second {
			t.Fatalf("a pass took %v, want less than the time to the next one", took)
		}
	})
}
