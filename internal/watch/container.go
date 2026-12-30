package watch

import (
	"fmt"
	"time"
)

// Container is what Docker says about one Container of a Service, or of
// Database DatabaseID. State is "" when it was gone before it could be read.
type Container struct {
	ID, Name, Project, Service   string
	DatabaseID                   int64
	State, Health, RestartPolicy string
	ExitCode, RestartCount       int
	OOMKilled                    bool
	// StartedAt is when it last started, by Docker or by hand.
	StartedAt time.Time
}

// verdict is what one reading says. neither opens nothing and closes nothing.
type verdict int

const (
	neither verdict = iota
	down
	fine
)

func (v verdict) String() string { return [...]string{"neither", "down", "fine"}[v] }

// Docker keeps restarting a Container that keeps failing. When this many
// readings within loopWindow found that it had restarted, the first and the
// last at least holdFor apart, that is a loop, also when each found it running.
// Readings count and not restarts, because something it needs may be away for a
// moment: Docker restarts it five times within seconds, then waits longer and
// longer, and all is well.
const (
	loopReadings = 3
	loopWindow   = 10 * time.Minute
)

type rise struct {
	at time.Time
	by int
}

// restarts is what the watcher remembers of one Container: when Docker
// restarted it lately, and whether that was a loop.
type restarts struct {
	seen    bool
	count   int // RestartCount at the last reading
	rises   []rise
	looping bool // was in a loop, and has not been up for loopWindow since
	exit    int  // the last exit code seen, 0 = none
}

// judge says what the reading c, made at now, means.
func (r *restarts) judge(c Container, now time.Time) (verdict, string) {
	r.read(c, now)
	switch c.State {
	case "exited":
		switch {
		case c.ExitCode != 0 && c.OOMKilled:
			return down, fmt.Sprintf("Stopped with exit code %d (out of memory)", c.ExitCode)
		case c.ExitCode != 0:
			return down, fmt.Sprintf("Stopped with exit code %d", c.ExitCode)
		case c.RestartPolicy == "always" || c.RestartPolicy == "unless-stopped":
			return down, "Stopped outside the panel"
		}
		return fine, "" // it did its work and ended
	case "created":
		return down, "Created but never started"
	case "dead":
		return down, "Docker could not remove it"
	case "restarting":
		return down, r.loopText()
	case "running":
		switch {
		case r.loop():
			return down, r.loopText()
		case c.Health == "unhealthy":
			return down, "Its health check is failing"
		case c.Health == "starting" || r.looping:
			return neither, ""
		}
		return fine, ""
	}
	return neither, ""
}

// read takes in c.
func (r *restarts) read(c Container, now time.Time) {
	switch {
	case !r.seen:
		// The watcher starts, or looked away. A Container that Docker restarted
		// may have been looping, so an open Alert is not over yet.
		*r = restarts{seen: true, looping: c.RestartCount > 0}
	case c.RestartCount < r.count: // started by hand, which repairs nothing
		*r = restarts{seen: true, looping: r.looping}
	case c.RestartCount > r.count:
		r.rises = append(r.rises, rise{now, c.RestartCount - r.count})
	}
	r.count = c.RestartCount
	if c.ExitCode != 0 { // 0 while it runs, whatever it stopped with
		r.exit = c.ExitCode
	}
	for len(r.rises) > 0 && now.Sub(r.rises[0].at) >= loopWindow {
		r.rises = r.rises[1:]
	}
	up := c.State == "running" && now.Sub(c.StartedAt) >= loopWindow
	r.looping = (r.looping || r.loop() || c.State == "restarting") && !up
}

func (r *restarts) loop() bool {
	n := len(r.rises)
	return n >= loopReadings && r.rises[n-1].at.Sub(r.rises[0].at) >= holdFor
}

func (r *restarts) loopText() string {
	text, times := "Keeps restarting", 0
	for _, rise := range r.rises {
		times += rise.by
	}
	if times >= loopReadings {
		text += fmt.Sprintf(": %d times in 10 minutes", times)
	}
	if r.exit != 0 {
		text += fmt.Sprintf(", last exit code %d", r.exit)
	}
	return text
}
