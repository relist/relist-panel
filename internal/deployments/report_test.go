package deployments

import (
	"context"
	"errors"
	"slices"
	"sync"
	"testing"
	"time"

	"relist-panel/internal/composes"
)

// failures collects what OnFailed is told, and what the row said at that time.
type failures struct {
	mu  sync.Mutex
	all []Deployment
}

func (f *failures) list() []Deployment {
	f.mu.Lock()
	defer f.mu.Unlock()
	return slices.Clone(f.all)
}

// watchFailures gives h a queue that reports to the result. Each report must
// come after the row is settled.
func (h *harness) watchFailures() *failures {
	f := &failures{}
	h.newQueue()
	h.q.d.OnFailed = func(ctx context.Context, d Deployment) {
		if err := ctx.Err(); err != nil {
			h.t.Errorf("reported with a context that is over: %v", err)
		}
		if row := h.get(d.ComposeID, d.Number); row.Status != StatusFailed || row.Reason != d.Reason {
			h.t.Errorf("reported before the row was settled: %+v", row)
		}
		f.mu.Lock()
		defer f.mu.Unlock()
		f.all = append(f.all, d)
	}
	return f
}

func (h *harness) wantFailure(f *failures, number int, step, reason string) {
	h.t.Helper()
	eventually(h.t, "a report", func() bool { return len(f.list()) > 0 })
	h.stop()
	got := f.list()
	if len(got) != 1 {
		h.t.Fatalf("%d reports, want 1: %+v", len(got), got)
	}
	if d := got[0]; d.Number != number || d.Status != StatusFailed || d.FailedStep != step || d.Reason != reason || d.FinishedAt == nil {
		h.t.Errorf("reported %+v, want #%d failed at %q: %q", d, number, step, reason)
	}
}

func TestOnFailedCalledOnEveryFailingPath(t *testing.T) {
	t.Run("a failing step", func(t *testing.T) {
		h := newHarness(t)
		f := h.watchFailures()
		h.comp.onDeploy = func(context.Context, int64, composes.DeployOptions) ([]string, error) {
			return nil, errors.New("port taken")
		}
		d := h.enqueue(h.a, ModeDeploy)
		h.start()
		h.wantFailure(f, d.Number, "deploy", "port taken")
	})
	t.Run("a panic in a step", func(t *testing.T) {
		h := newHarness(t)
		f := h.watchFailures()
		h.comp.onDeploy = func(context.Context, int64, composes.DeployOptions) ([]string, error) { panic("boom") }
		d := h.enqueue(h.a, ModeDeploy)
		h.start()
		h.wantFailure(f, d.Number, "deploy", reasonInternal)
	})
	t.Run("before its first step", func(t *testing.T) {
		h := newHarness(t)
		f := h.watchFailures()
		d := h.enqueue(h.a, ModeDeploy)
		if _, err := h.db.Exec(`UPDATE deployment_snapshots SET snapshot = '{'`); err != nil {
			t.Fatal(err)
		}
		h.start()
		h.wantFailure(f, d.Number, "", "could not load deployment snapshot")
	})
	t.Run("a restart", func(t *testing.T) {
		h := newHarness(t)
		f := h.watchFailures()
		var want []int64
		for _, id := range []int64{h.a, h.b} {
			d := h.enqueue(id, ModeDeploy)
			if err := h.store.Start(t.Context(), d.ID, []string{"deploy"}, time.Now()); err != nil {
				t.Fatal(err)
			}
			if err := h.store.SetStep(t.Context(), d.ID, "deploy"); err != nil {
				t.Fatal(err)
			}
			want = append(want, d.ID)
		}
		h.start()
		eventually(t, "two reports", func() bool { return len(f.list()) >= 2 })
		h.stop()
		var got []int64
		for _, d := range f.list() {
			got = append(got, d.ID)
			if d.Status != StatusFailed || d.FailedStep != "deploy" || d.Reason != reasonRestarted || d.FinishedAt == nil {
				t.Errorf("reported %+v", d)
			}
		}
		if !slices.Equal(got, want) {
			t.Errorf("reported %v, want %v", got, want)
		}
	})
}

func TestOnFailedNotCalled(t *testing.T) {
	for _, c := range []struct {
		name string
		run  func(h *harness)
	}{
		{"a success", func(h *harness) {
			d := h.enqueue(h.a, ModeDeploy)
			h.start()
			h.waitSettled(h.a, d.Number)
		}},
		{"a cancel while it builds", func(h *harness) {
			h.gitSource(h.a)
			h.build.onBuild = func(ctx context.Context, _ composes.BuildOptions) error { <-ctx.Done(); return ctx.Err() }
			d := h.enqueue(h.a, ModeBuild)
			h.start()
			h.waitEvent("build:web", 1)
			if err := h.q.Cancel(context.Background(), h.a, d.Number); err != nil {
				h.t.Fatal(err)
			}
		}},
		{"a deleted Compose", func(h *harness) {
			d := h.enqueue(h.a, ModeDeploy)
			h.comp.gone[h.a] = true
			h.start()
			h.waitSettled(h.a, d.Number)
		}},
		{"a cancel before its start", func(h *harness) {
			d := h.enqueue(h.a, ModeDeploy)
			if err := h.q.Cancel(context.Background(), h.a, d.Number); err != nil {
				h.t.Fatal(err)
			}
			if err := h.q.settleUnstarted(context.Background(), d, failed("", "x")); err != nil {
				h.t.Fatal(err)
			}
			h.start()
		}},
	} {
		t.Run(c.name, func(t *testing.T) {
			h := newHarness(t)
			f := h.watchFailures()
			c.run(h)
			// A later one proves the worker is past the one in question.
			d := h.enqueue(h.b, ModeDeploy)
			h.waitSettled(h.b, d.Number)
			h.stop()
			if got := f.list(); len(got) != 0 {
				t.Errorf("reported %+v", got)
			}
		})
	}
}

func TestPanicInOnFailedIsContained(t *testing.T) {
	h := newHarness(t)
	h.newQueue()
	h.q.d.OnFailed = func(context.Context, Deployment) { panic("boom") }
	h.comp.onDeploy = func(_ context.Context, id int64, _ composes.DeployOptions) ([]string, error) {
		if id == h.a {
			return nil, errors.New("port taken")
		}
		return nil, nil
	}
	interrupted := h.enqueue(h.b, ModeDeploy)
	if err := h.store.Start(t.Context(), interrupted.ID, []string{"deploy"}, time.Now()); err != nil {
		t.Fatal(err)
	}
	first, second := h.enqueue(h.a, ModeDeploy), h.enqueue(h.b, ModeDeploy)
	h.start()
	if d := h.waitSettled(h.b, second.Number); d.Status != StatusSucceeded {
		t.Errorf("the next Deployment: %+v", d)
	}
	if d := h.get(h.a, first.Number); d.Status != StatusFailed || d.Reason != "port taken" {
		t.Errorf("the failed one: %+v", d)
	}
}
