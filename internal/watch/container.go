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
}

// verdict is what one reading says. neither opens nothing and closes nothing.
type verdict int

const (
	neither verdict = iota
	down
	fine
)

func (v verdict) String() string { return [...]string{"neither", "down", "fine"}[v] }

// Docker keeps restarting a Container that keeps failing. This many restarts
// within loopWindow count as a loop, also when every reading finds it running.
const (
	loopRestarts = 3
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
	last    time.Time // when it last restarted
	looping bool
	exit    int // the last exit code seen, 0 = none
}

// judge says what the reading c, made at now, means.
func (r *restarts) judge(c Container, now time.Time) (verdict, string) {
	lately := r.read(c, now)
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
		return down, r.loopText(lately)
	case "running":
		switch {
		case lately >= loopRestarts:
			return down, r.loopText(lately)
		case c.Health == "unhealthy":
			return down, "Its health check is failing"
		case c.Health == "starting" || r.looping:
			return neither, ""
		}
		return fine, ""
	}
	return neither, ""
}

// read takes in c and answers how often it restarted within loopWindow.
func (r *restarts) read(c Container, now time.Time) int {
	switch {
	case !r.seen || c.RestartCount < r.count: // new to the watcher, or started by hand
		*r = restarts{seen: true}
	case c.RestartCount > r.count:
		r.rises = append(r.rises, rise{now, c.RestartCount - r.count})
		r.last = now
	}
	r.count = c.RestartCount
	if c.ExitCode != 0 { // 0 while it runs, whatever it stopped with
		r.exit = c.ExitCode
	}
	lately := 0
	for len(r.rises) > 0 && now.Sub(r.rises[0].at) >= loopWindow {
		r.rises = r.rises[1:]
	}
	for _, rise := range r.rises {
		lately += rise.by
	}
	if c.State == "restarting" {
		r.last = now
	}
	r.looping = (r.looping || lately >= loopRestarts || c.State == "restarting") && now.Sub(r.last) < loopWindow
	return lately
}

func (r *restarts) loopText(lately int) string {
	text := "Keeps restarting"
	if lately >= loopRestarts {
		text += fmt.Sprintf(": %d times in 10 minutes", lately)
	}
	if r.exit != 0 {
		text += fmt.Sprintf(", last exit code %d", r.exit)
	}
	return text
}
