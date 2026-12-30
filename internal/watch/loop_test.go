package watch

import (
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"
)

// app is Service web under `restart: always`, the way Docker runs it: it ends
// lasts after each start, until one start at or after healed stays up.
type app struct {
	started time.Time
	lasts   time.Duration
	healed  time.Time // zero: never
}

func (a app) at(now time.Time) Container {
	c := web("running")
	c.RestartPolicy, c.StartedAt = "always", a.started
	wait := time.Duration(0)
	for a.healed.IsZero() || c.StartedAt.Before(a.healed) {
		ended := c.StartedAt.Add(a.lasts)
		if ended.After(now) {
			return c
		}
		// Docker waits 100 ms and then twice as long each time, up to a minute,
		// and starts over with one that ran for 10 seconds.
		if wait = min(2*wait, time.Minute); wait == 0 || a.lasts >= 10*time.Second {
			wait = 100 * time.Millisecond
		}
		c.RestartCount++
		if ended.Add(wait).After(now) {
			c.State, c.ExitCode = "restarting", 1
			return c
		}
		c.StartedAt = ended.Add(wait)
	}
	return c
}

// run makes n passes over a.
func (r *rig) run(a app, n int) {
	for range n {
		r.containers = []Container{a.at(r.now)}
		r.pass(1)
	}
}

// told is what the Admins heard: not the corrections.
func (r *rig) told() []string {
	return slices.DeleteFunc(slices.Clone(r.rec.log), func(s string) bool { return strings.HasPrefix(s, "correct") })
}

// What a Service needs is away for a while, so it ends soon after each start.
// If it is up for good within 2 minutes nobody hears of it, however often
// Docker restarted it.
func TestHealedBurstIsNotTold(t *testing.T) {
	for _, lasts := range []time.Duration{0, time.Second, 5 * time.Second} {
		for away := 5 * time.Second; away < 2*time.Minute; away += 5 * time.Second {
			for phase := range 30 {
				at := t0.Add(5*time.Minute + time.Duration(phase)*time.Second)
				burst := app{started: at, lasts: lasts, healed: at.Add(away)}
				if c := burst.at(at.Add(2 * time.Minute)); c.StartedAt.Before(burst.healed) {
					continue // Docker started it again later than that
				}
				r := newRig(t)
				r.run(app{started: t0, healed: t0}, 10) // up for 5 minutes
				r.run(burst, 40)
				if told := r.told(); len(told) > 0 {
					t.Fatalf("away for %v, lasting %v, from second %d of a pass: told %q", away, lasts, phase, told)
				}
			}
		}
	}
}

func TestLoopIsToldOnceAndNotOverWhileItGoesOn(t *testing.T) {
	for _, lasts := range []time.Duration{1, 20, 40, 55, 60, 90, 120, 180} {
		a := app{started: t0, lasts: lasts * time.Second}
		for name, happens := range map[string]func(r *rig){
			"nothing":                func(r *rig) {},
			"the panel restarts":     func(r *rig) { r.restart() },
			"a lock":                 func(r *rig) { r.suspended = true; r.run(a, 1); r.suspended = false },
			"a Deployment fails":     func(r *rig) { r.deploying[3] = true; r.run(a, 2); r.deploying[3] = false },
			"Restart is pressed":     func(r *rig) { a.started = r.now }, // the count starts over
			"Docker does not answer": func(r *rig) { r.dockerErr = errBoom; r.run(a, 3); r.dockerErr = nil },
		} {
			t.Run(fmt.Sprintf("%ds, %s", lasts, name), func(t *testing.T) {
				a.started = t0
				r := newRig(t)
				r.run(a, 30)
				if told := r.told(); len(told) != 1 || !strings.HasPrefix(told[0], "raise Service down: web | Keeps restarting") {
					t.Fatalf("told %q, want one Service down", told)
				}
				r.rec.log = nil
				happens(r)
				r.run(a, 60)
				if told := r.told(); len(told) > 0 {
					t.Errorf("told %q while it goes on", told)
				}
			})
		}
	}
}

func TestLoopIsOverAfterTenMinutesUp(t *testing.T) {
	r := newRig(t)
	a := app{started: t0, lasts: 55 * time.Second}
	r.run(a, 30)
	r.rec.log = nil
	a.healed = r.now // up from 15:35.8 on
	r.run(a, 25)     // to 27:00
	if told := r.told(); len(told) > 0 {
		t.Fatalf("told %q less than 12 minutes after it came up", told)
	}
	r.run(a, 2)
	if told := r.told(); len(told) != 1 || !strings.HasPrefix(told[0], "end Service back: web") {
		t.Errorf("told %q, want one Service back", told)
	}
}

// A Deployment that repairs it brings a new Container, which owes nothing.
func TestANewContainerEndsTheLoop(t *testing.T) {
	r := newRig(t)
	r.run(app{started: t0, lasts: 55 * time.Second}, 30)
	r.rec.log = nil
	c := web("running")
	c.ID, c.StartedAt = "c2", r.now
	r.containers = []Container{c}
	r.pass(4)
	r.did()
	r.pass(1)
	if told := r.told(); len(told) != 1 || !strings.HasPrefix(told[0], "end Service back: web") {
		t.Errorf("told %q, want one Service back", told)
	}
}
