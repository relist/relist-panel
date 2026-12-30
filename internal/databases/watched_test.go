package databases

import (
	"context"
	"testing"
)

func (r *rig) watched(t *testing.T) []WatchedDatabase {
	t.Helper()
	all, err := r.svc.Watched(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	return all
}

func (r *rig) wantBusy(t *testing.T, when string, want ...bool) {
	t.Helper()
	all := r.watched(t)
	if len(all) != len(want) {
		t.Fatalf("%s: watched = %+v", when, all)
	}
	for i, busy := range want {
		if all[i].Busy != busy {
			t.Errorf("%s: %s busy = %v, want %v", when, all[i].Name, all[i].Busy, busy)
		}
	}
}

func TestWatched(t *testing.T) {
	r := newRig(t)
	ctx := context.Background()
	main, old, gone := r.create(t, "main", "postgres", "18"), r.create(t, "old", "postgres", "18"), r.create(t, "gone", "postgres", "18")
	if err := r.svc.Stop(ctx, old.ID); err != nil {
		t.Fatal(err)
	}
	if err := r.svc.Delete(ctx, gone.ID, "gone", true); err != nil {
		t.Fatal(err)
	}
	r.svc.Wait()
	// What an operation refused is not the Database being down.
	if err := r.store.SetLastError(ctx, main.ID, "a refused drop"); err != nil {
		t.Fatal(err)
	}
	want := []WatchedDatabase{{ID: main.ID, Name: "main", Wanted: true}, {ID: old.ID, Name: "old"}}
	if got := r.watched(t); len(got) != 2 || got[0] != want[0] || got[1] != want[1] {
		t.Fatalf("watched = %+v, want %+v", got, want)
	}
}

func TestWatchedBusy(t *testing.T) {
	r := newRig(t)
	ctx := context.Background()
	a := r.create(t, "a", "postgres", "18")
	r.create(t, "b", "postgres", "18")
	r.wantBusy(t, "at rest", false, false)

	if err := r.svc.beginJob(a.ID, JobKindBackup); err != nil {
		t.Fatal(err)
	}
	r.wantBusy(t, "during a job", true, false)
	r.svc.endJob(a.ID)

	unlock := r.svc.lock(a.ID) // Start, Stop, Restart and a change of settings hold it
	r.wantBusy(t, "during an operation", true, false)
	unlock()
	r.wantBusy(t, "after both", false, false)

	r.svc.HoldJobs()
	r.wantBusy(t, "before Recover", true, true)
	r.svc.Recover(ctx)
	r.wantBusy(t, "after Recover", false, false)
}

func TestWatchedWhileBringingUp(t *testing.T) {
	r := newRig(t)
	ctx := context.Background()
	creating, release := make(chan struct{}), make(chan struct{})
	r.host.onCreate = func() { creating <- struct{}{}; <-release }
	during := func(when string, run func(), want ...bool) {
		t.Helper()
		done := make(chan struct{})
		go func() { defer close(done); run() }()
		<-creating
		r.wantBusy(t, "during "+when, want...)
		release <- struct{}{}
		<-done
		want = make([]bool, len(want))
		r.wantBusy(t, "after "+when, want...)
	}
	during("the first Create", func() { r.create(t, "a", "postgres", "18") }, true)
	during("the second Create", func() { r.create(t, "b", "postgres", "18") }, false, true)
	// StartWanted goes through them one at a time: the one it has not come to
	// yet is as missing as the one it is at.
	r.host.mu.Lock()
	delete(r.host.containers, ContainerName(1))
	r.host.mu.Unlock()
	during("StartWanted", func() { _ = r.svc.StartWanted(ctx) }, true, true)
}
