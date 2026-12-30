package databases

import (
	"context"
	"errors"
	"slices"
	"strings"
	"testing"
)

// watchSchedule collects the failures the Service reports.
func (r *rig) watchSchedule() *[]ScheduleFailure {
	got := &[]ScheduleFailure{}
	r.svc.d.OnScheduleFailed = func(_ context.Context, f ScheduleFailure) { *got = append(*got, f) }
	return got
}

// dumpsOf scripts a cluster of names whose dumps fail for the ones in bad.
func (r *rig) dumpsOf(names string, bad ...string) {
	r.host.script("psql -U postgres -At -c SELECT datname", func(req ExecRequest) (int, error) {
		_, err := req.Stdout.Write([]byte(strings.ReplaceAll(names, " ", "\n") + "\n"))
		return 0, err
	})
	r.host.script("pg_dump -U postgres", func(req ExecRequest) (int, error) {
		for _, name := range bad {
			if slices.Contains(req.Env, "PGDATABASE="+name) {
				return 1, nil
			}
		}
		_, err := req.Stdout.Write([]byte("SELECT 1;\n"))
		return 0, err
	})
}

// scheduled is a rig whose daily Backup is due.
func scheduled(t *testing.T, edit func(*rig, *Schedule)) (*rig, *[]ScheduleFailure) {
	t.Helper()
	r := newRig(t)
	d := r.create(t, "Shop", "postgres", "18")
	r.useClock(day(15, 3, 0))
	r.schedule(t, d.ID, func(sc *Schedule) {
		if edit != nil {
			edit(r, sc)
		}
	}, day(14, 3, 0))
	return r, r.watchSchedule()
}

// copied is an edit for scheduled: its Backups are copied to minio.
func copied(t *testing.T) func(*rig, *Schedule) {
	return func(r *rig, sc *Schedule) {
		r.withDestination(t)
		r.toDestination(sc)
	}
}

func wantReport(t *testing.T, got []ScheduleFailure, cause ScheduleCause, text string) {
	t.Helper()
	if len(got) != 1 {
		t.Fatalf("%d reports, want 1: %+v", len(got), got)
	}
	if f := got[0]; f.DatabaseID != 1 || f.Database != "Shop" || f.Cause != cause || f.Text() != text {
		t.Errorf("report = %+v, %q\nwant %q", f, f.Text(), text)
	}
}

func TestScheduleFailureOnePerRun(t *testing.T) {
	r, got := scheduled(t, nil)
	r.dumpsOf("app web log", "app", "web")
	r.svc.tick(t.Context())
	wantReport(t, *got, CauseFailed, "2 of 3 databases failed")
	if !strings.HasPrefix((*got)[0].Err, "app: ") {
		t.Errorf("err = %q, want the first failure", (*got)[0].Err)
	}
	r.svc.tick(t.Context())
	if len(*got) != 1 {
		t.Errorf("reported again without a run: %+v", *got)
	}
}

func TestScheduleFailureMissingDatabaseCounts(t *testing.T) {
	r, got := scheduled(t, func(_ *rig, sc *Schedule) { sc.All, sc.Databases = false, []string{"app", "gone"} })
	r.dumpsOf("app")
	r.svc.tick(t.Context())
	wantReport(t, *got, CauseFailed, "1 of 2 databases failed")
}

func TestScheduleFailureNothingMade(t *testing.T) {
	r, got := scheduled(t, nil)
	r.host.script("psql -U postgres -At -c SELECT datname", func(ExecRequest) (int, error) { return 0, errors.New("no socket") })
	r.svc.tick(t.Context())
	wantReport(t, *got, CauseFailed, "No Backup was made")
	if !strings.Contains((*got)[0].Err, "no socket") {
		t.Errorf("err = %q", (*got)[0].Err)
	}
}

func TestScheduleFailureCopies(t *testing.T) {
	for _, c := range []struct {
		bad  []string
		want string
	}{{nil, "3 copies to minio failed"}, {[]string{"app"}, "1 of 3 databases failed; 2 copies to minio failed"},
		{[]string{"app", "web"}, "2 of 3 databases failed; 1 copy to minio failed"}} {
		r, got := scheduled(t, copied(t))
		r.svc.d.Destinations.(fakeOpener).remote.putErr = errors.New("connection refused")
		r.dumpsOf("app web log", c.bad...)
		r.svc.tick(t.Context())
		wantReport(t, *got, CauseFailed, c.want)
	}
}

func TestScheduleFailureSkipped(t *testing.T) {
	r, got := scheduled(t, nil)
	if err := r.host.Stop(t.Context(), ContainerName(1)); err != nil {
		t.Fatal(err)
	}
	r.svc.tick(t.Context())
	wantReport(t, *got, CauseSkipped, "Skipped: the Database was not running")

	r, got = scheduled(t, nil)
	if err := r.svc.Stop(t.Context(), 1); err != nil {
		t.Fatal(err)
	}
	r.svc.tick(t.Context())
	if len(*got) != 0 {
		t.Errorf("the Admin stopped it, reported %+v", *got)
	}
}

func TestScheduleFailurePanic(t *testing.T) {
	r, got := scheduled(t, nil)
	r.host.script("pg_dump -U postgres", func(ExecRequest) (int, error) { panic("boom") })
	r.svc.tick(t.Context())
	wantReport(t, *got, CausePanicked, "The run stopped on an internal error")

	// A report that panics is not a failed run.
	r, _ = scheduled(t, nil)
	r.dumpsOf("app", "app")
	calls := 0
	r.svc.d.OnScheduleFailed = func(context.Context, ScheduleFailure) { calls++; panic("boom") }
	r.svc.tick(t.Context())
	if d, err := r.store.Get(t.Context(), 1); err != nil || calls != 1 || d.LastError != "" {
		t.Errorf("%d reports, last error %q, %v", calls, d.LastError, err)
	}
}

func (r *rig) running(t *testing.T, databaseID int64, trigger, status string, copying bool) {
	t.Helper()
	b, err := r.store.InsertBackup(t.Context(), Backup{DatabaseID: databaseID, Trigger: trigger, LogicalName: "app"})
	if err != nil {
		t.Fatal(err)
	}
	if status != JobRunning {
		if err := r.store.FinishBackup(t.Context(), b.ID, Backup{Status: status, FileName: "f"}); err != nil {
			t.Fatal(err)
		}
	}
	if copying {
		if _, err := r.store.InsertUpload(t.Context(), Upload{BackupID: b.ID, DestinationID: 1, ObjectKey: "k", Status: UploadRunning}); err != nil {
			t.Fatal(err)
		}
	}
}

func TestScheduleFailureAfterRestart(t *testing.T) {
	r := newRig(t)
	for _, name := range []string{"Shop", "Blog", "Wiki"} {
		r.create(t, name, "postgres", "18")
	}
	r.withDestination(t)
	got := r.watchSchedule()
	r.running(t, 1, TriggerScheduled, JobSucceeded, true)
	r.running(t, 1, TriggerScheduled, JobSucceeded, true)
	r.running(t, 2, TriggerScheduled, JobRunning, false)
	r.running(t, 2, TriggerScheduled, JobSucceeded, true)
	r.running(t, 3, TriggerScheduled, JobSucceeded, false)
	if err := r.svc.Startup(t.Context()); err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, f := range *got {
		names = append(names, f.Database)
		if f.Cause != CauseRestarted || f.Text() != "The panel stopped during the run" {
			t.Errorf("report = %+v, %q", f, f.Text())
		}
	}
	slices.Sort(names)
	if !slices.Equal(names, []string{"Blog", "Shop"}) {
		t.Errorf("reported %v, want one for Blog and one for Shop", names)
	}
}

func TestManualAndPreBackupsDoNotReport(t *testing.T) {
	r := newRig(t)
	d := r.create(t, "Shop", "postgres", "18")
	r.withDestination(t)
	got := r.watchSchedule()
	r.dumpsOf("app", "app")
	if _, err := r.svc.StartBackup(t.Context(), d.ID, BackupRequest{Databases: []string{"app"}}); err != nil {
		t.Fatal(err)
	}
	r.svc.Wait()
	for _, trigger := range []string{TriggerManual, TriggerPreRestore} {
		r.running(t, d.ID, trigger, JobRunning, false)
		r.running(t, d.ID, trigger, JobSucceeded, true)
	}
	if err := r.svc.Startup(t.Context()); err != nil {
		t.Fatal(err)
	}
	if len(*got) != 0 {
		t.Errorf("reported %+v", *got)
	}
}

func TestScheduleSuccessReportsNothing(t *testing.T) {
	r, got := scheduled(t, copied(t))
	r.dumpsOf("app web")
	r.svc.tick(t.Context())
	if list := r.backups(t, 1); len(list) != 2 || len(*got) != 0 {
		t.Errorf("%d Backups, reported %+v", len(list), *got)
	}
}
