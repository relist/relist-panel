package watch

import (
	"testing"
	"time"
)

var t0 = time.Date(2026, 7, 1, 12, 0, 0, 0, time.UTC)

func TestOneContainer(t *testing.T) {
	for _, tc := range []struct {
		name string
		c    Container
		want verdict
		text string
	}{
		{"crashed", Container{State: "exited", ExitCode: 1, RestartPolicy: "no"}, down, "Stopped with exit code 1"},
		{"out of memory", Container{State: "exited", ExitCode: 137, OOMKilled: true}, down, "Stopped with exit code 137 (out of memory)"},
		{"stopped by hand", Container{State: "exited", RestartPolicy: "unless-stopped"}, down, "Stopped outside the panel"},
		{"stopped by hand, always", Container{State: "exited", RestartPolicy: "always"}, down, "Stopped outside the panel"},
		{"restarting", Container{State: "restarting", ExitCode: 1}, down, "Keeps restarting, last exit code 1"},
		{"unhealthy", Container{State: "running", Health: "unhealthy"}, down, "Its health check is failing"},
		{"created", Container{State: "created"}, down, "Created but never started"},
		{"dead", Container{State: "dead"}, down, "Docker could not remove it"},

		{"finished", Container{State: "exited", RestartPolicy: "no"}, fine, ""},
		{"finished, no policy", Container{State: "exited"}, fine, ""},
		{"finished, on-failure", Container{State: "exited", RestartPolicy: "on-failure"}, fine, ""},
		{"running", Container{State: "running"}, fine, ""},
		{"healthy", Container{State: "running", Health: "healthy"}, fine, ""},
		{"restarted long ago", Container{State: "running", RestartCount: 40, StartedAt: t0.Add(-time.Hour)}, fine, ""},
		{"restarted lately", Container{State: "running", RestartCount: 1, StartedAt: t0.Add(-time.Minute)}, neither, ""},

		{"starting", Container{State: "running", Health: "starting"}, neither, ""},
		{"paused", Container{State: "paused"}, neither, ""},
		{"removing", Container{State: "removing"}, neither, ""},
		{"gone before it was read", Container{}, neither, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, text := new(restarts).judge(tc.c, t0)
			if got != tc.want || text != tc.text {
				t.Errorf("got %v %q, want %v %q", got, text, tc.want, tc.text)
			}
		})
	}
}

func TestRestartLoop(t *testing.T) {
	const min = time.Minute
	type reading struct {
		at   time.Duration
		c    Container
		up   time.Duration // how long ago it was started
		want verdict
		text string
	}
	running := func(count int) Container { return Container{State: "running", RestartCount: count} }
	for name, readings := range map[string][]reading{
		"counted while it runs": {
			{0, Container{State: "running", RestartCount: 4, ExitCode: 1}, time.Hour, fine, ""},
			{4 * min, Container{State: "running", RestartCount: 6, ExitCode: 1}, 0, fine, ""},
			{6 * min, Container{State: "running", RestartCount: 7, ExitCode: 1}, 0, fine, ""},
			{9 * min, Container{State: "running", RestartCount: 9, ExitCode: 1}, 0, down, "Keeps restarting: 5 times in 10 minutes, last exit code 1"},
		},
		// Docker answers exit code 0 for a running Container, whatever it
		// stopped with before.
		"no exit code seen": {
			{0, running(0), 0, fine, ""},
			{1 * min, running(1), 0, fine, ""},
			{2 * min, running(2), 0, fine, ""},
			{3 * min, running(3), 0, down, "Keeps restarting: 3 times in 10 minutes"},
		},
		"the exit code seen between two runs": {
			{0, running(0), 0, fine, ""},
			{1 * min, Container{State: "restarting", RestartCount: 2, ExitCode: 3}, 0, down, "Keeps restarting, last exit code 3"},
			{2 * min, running(4), 0, neither, ""},
			{3 * min, running(5), 0, down, "Keeps restarting: 5 times in 10 minutes, last exit code 3"},
		},
		"many times at once": {
			{0, running(0), 0, fine, ""},
			{1 * min, running(8), 0, fine, ""},
			{5 * min, running(9), 0, fine, ""},
		},
		"three times within two minutes": {
			{0, running(0), 0, fine, ""},
			{30 * time.Second, running(5), 0, fine, ""},
			{60 * time.Second, running(6), 0, fine, ""},
			{90 * time.Second, running(7), 0, fine, ""},
			{5 * min, running(7), 4 * min, fine, ""},
		},
		"calms down": {
			{0, running(0), 0, fine, ""},
			{1 * min, running(1), 0, fine, ""},
			{3 * min, running(2), 0, fine, ""},
			{5 * min, running(3), 0, down, "Keeps restarting: 3 times in 10 minutes"},
			{10*min + 59*time.Second, running(3), 6 * min, down, "Keeps restarting: 3 times in 10 minutes"},
			{14 * min, running(3), 9 * min, neither, ""},
			{15 * min, running(3), 10 * min, fine, ""},
			{16 * min, running(4), 0, fine, ""}, // one more is not a loop
		},
		"calms down after restarting was seen": {
			{0, Container{State: "restarting", RestartCount: 7, ExitCode: 1}, 0, down, "Keeps restarting, last exit code 1"},
			{9 * min, running(7), 9 * min, neither, ""},
			{10 * min, running(7), 10 * min, fine, ""},
		},
		"started by hand in a loop": {
			{0, running(0), 0, fine, ""},
			{1 * min, running(3), 0, fine, ""},
			{2 * min, running(4), 0, fine, ""},
			{3 * min, running(5), 0, down, "Keeps restarting: 5 times in 10 minutes"},
			{4 * min, running(0), 0, neither, ""},
			{13 * min, running(0), 9 * min, neither, ""},
			{14 * min, running(0), 10 * min, fine, ""},
		},
		"started by hand after a few restarts": {
			{0, running(0), 0, fine, ""},
			{1 * min, running(5), 0, fine, ""},
			{2 * min, running(0), 0, fine, ""},
			{3 * min, running(1), 0, fine, ""}, // the count starts over
			{4 * min, running(2), 0, fine, ""},
		},
		// It may have been looping before the watcher could know.
		"new to the watcher, restarted by Docker lately": {
			{0, running(1), 9 * min, neither, ""},
			{1 * min, running(1), 10 * min, fine, ""},
		},
		"new to the watcher, started by hand lately": {
			{0, running(0), 0, fine, ""},
		},
		"unhealthy as well": {
			{0, running(0), 0, fine, ""},
			{1 * min, running(1), 0, fine, ""},
			{2 * min, running(2), 0, fine, ""},
			{3 * min, Container{State: "running", Health: "unhealthy", RestartCount: 3}, 0, down, "Keeps restarting: 3 times in 10 minutes"},
			{4 * min, Container{State: "running", Health: "starting", RestartCount: 4}, 0, down, "Keeps restarting: 4 times in 10 minutes"},
		},
	} {
		t.Run(name, func(t *testing.T) {
			var r restarts
			for _, reading := range readings {
				now := t0.Add(reading.at)
				reading.c.StartedAt = now.Add(-reading.up)
				if got, text := r.judge(reading.c, now); got != reading.want || text != reading.text {
					t.Errorf("at %v: got %v %q, want %v %q", reading.at, got, text, reading.want, reading.text)
				}
			}
		})
	}
}
