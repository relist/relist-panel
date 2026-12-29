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
		{"restarted long ago", Container{State: "running", RestartCount: 40}, fine, ""},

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
	type reading struct {
		at   time.Duration
		c    Container
		want verdict
		text string
	}
	running := func(count int) Container { return Container{State: "running", RestartCount: count} }
	for name, readings := range map[string][]reading{
		"counted while it runs": {
			{0, Container{State: "running", RestartCount: 4, ExitCode: 1}, fine, ""},
			{4 * time.Minute, Container{State: "running", RestartCount: 6, ExitCode: 1}, fine, ""},
			{9 * time.Minute, Container{State: "running", RestartCount: 9, ExitCode: 1}, down, "Keeps restarting: 5 times in 10 minutes, last exit code 1"},
		},
		// Docker answers exit code 0 for a running Container, whatever it
		// stopped with before.
		"no exit code seen": {
			{0, running(0), fine, ""},
			{time.Minute, running(3), down, "Keeps restarting: 3 times in 10 minutes"},
		},
		"the exit code seen between two runs": {
			{0, running(0), fine, ""},
			{time.Minute, Container{State: "restarting", RestartCount: 2, ExitCode: 3}, down, "Keeps restarting, last exit code 3"},
			{2 * time.Minute, running(4), down, "Keeps restarting: 4 times in 10 minutes, last exit code 3"},
		},
		"calms down": {
			{0, running(0), fine, ""},
			{1 * time.Minute, running(2), fine, ""},
			{5 * time.Minute, running(3), down, "Keeps restarting: 3 times in 10 minutes"},
			{10*time.Minute + 59*time.Second, running(3), down, "Keeps restarting: 3 times in 10 minutes"},
			{14 * time.Minute, running(3), neither, ""}, // 9 minutes after the last one
			{15 * time.Minute, running(3), fine, ""},
			{16 * time.Minute, running(4), fine, ""}, // one more is not a loop
		},
		"calms down after restarting was seen": {
			{0, Container{State: "restarting", RestartCount: 7, ExitCode: 1}, down, "Keeps restarting, last exit code 1"},
			{9 * time.Minute, running(7), neither, ""},
			{10 * time.Minute, running(7), fine, ""},
		},
		"started by hand": {
			{0, running(0), fine, ""},
			{time.Minute, running(5), down, "Keeps restarting: 5 times in 10 minutes"},
			{2 * time.Minute, running(0), fine, ""},
			{3 * time.Minute, running(2), fine, ""},
			{4 * time.Minute, running(3), down, "Keeps restarting: 3 times in 10 minutes"},
		},
		"unhealthy as well": {
			{0, running(0), fine, ""},
			{time.Minute, Container{State: "running", Health: "starting", RestartCount: 3}, down, "Keeps restarting: 3 times in 10 minutes"},
		},
	} {
		t.Run(name, func(t *testing.T) {
			var r restarts
			for _, reading := range readings {
				if got, text := r.judge(reading.c, t0.Add(reading.at)); got != reading.want || text != reading.text {
					t.Errorf("at %v: got %v %q, want %v %q", reading.at, got, text, reading.want, reading.text)
				}
			}
		})
	}
}
