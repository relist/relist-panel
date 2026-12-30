package vulnscan

import (
	"context"
	"database/sql"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"
)

// fakeReporter keeps what it is told as "CVE-1 CVE-2 in app:1 other:1".
type fakeReporter struct {
	held  bool
	err   error
	calls []string
}

func (r *fakeReporter) Held(context.Context) bool { return r.held }

func (r *fakeReporter) CriticalCVEs(_ context.Context, tx *sql.Tx, cves, images []string) error {
	r.calls = append(r.calls, strings.Join(cves, " ")+" in "+strings.Join(images, " "))
	if r.err != nil {
		return r.err
	}
	// What a reporter writes is part of the same transaction.
	_, err := tx.Exec(`INSERT INTO alerts (kind, subject, lasting, title, since, opened_at) VALUES ('critical_vulnerability', 'x', 0, 'x', 1, 1)`)
	return err
}

func found(severity Severity, cves ...string) Report {
	var r Report
	for _, id := range cves {
		r.Findings = append(r.Findings, Finding{VulnID: id, PkgName: "p", InstalledVersion: "1", Severity: severity})
	}
	return r
}

// reporting runs f on a fake clock with a harness whose worker reports to rep.
func reporting(t *testing.T, f func(h *harness, rep *fakeReporter)) {
	synctest.Test(t, func(t *testing.T) {
		h := newHarness(t)
		h.enable()
		rep := &fakeReporter{}
		h.svc.d.Reporter = rep
		f(h, rep)
	})
}

// scan queues images, and waits until the worker is idle again.
func (h *harness) scan(images ...string) {
	h.t.Helper()
	for _, id := range images {
		if err := h.svc.ScanImage(context.Background(), id, ReasonManual); err != nil {
			h.t.Fatal(err)
		}
	}
	synctest.Wait()
}

func (h *harness) want(rep *fakeReporter, calls ...string) {
	h.t.Helper()
	if !slices.Equal(rep.calls, calls) {
		h.t.Fatalf("reports = %q\nwant %q", rep.calls, calls)
	}
}

func (h *harness) unreported() int {
	h.t.Helper()
	var n int
	if err := h.store.db.QueryRow(`SELECT COUNT(*) FROM vulnerability_first_seen WHERE notified_at IS NULL`).Scan(&n); err != nil {
		h.t.Fatal(err)
	}
	return n
}

func TestOneReportPerBatch(t *testing.T) {
	reporting(t, func(h *harness, rep *fakeReporter) {
		h.scanner.reports["sha256:app"] = found(SeverityCritical, "CVE-3", "CVE-1")
		h.scanner.reports["sha256:other"] = found(SeverityCritical, "CVE-2", "CVE-1")
		h.scanner.reports["sha256:third"] = found(SeverityHigh, "CVE-9")
		for _, id := range []string{"sha256:other", "sha256:app", "sha256:third"} {
			if _, err := h.store.Enqueue(context.Background(), KindImage, id, ReasonDaily, t0); err != nil {
				h.t.Fatal(err)
			}
		}
		h.scanner.onScan = func(string) { h.want(rep) } // nothing before the last scan is stored
		h.start()
		synctest.Wait()
		h.want(rep, "CVE-1 CVE-2 CVE-3 in app:1 other:1")
		var stamped int64
		if err := h.store.db.QueryRow(`SELECT COUNT(*) FROM vulnerability_first_seen WHERE notified_at = ?`, t0.Unix()).Scan(&stamped); err != nil || stamped != 3 || h.unreported() != 1 {
			h.t.Errorf("%d stamped, %d not (%v), want 3 and the High one", stamped, h.unreported(), err)
		}
	})
}

func TestReportedCVEsAreNotRepeated(t *testing.T) {
	reporting(t, func(h *harness, rep *fakeReporter) {
		h.scanner.reports["sha256:app"] = found(SeverityCritical, "CVE-1")
		h.start()
		h.scan("sha256:app")
		h.scan("sha256:app")
		h.want(rep, "CVE-1 in app:1")
		h.scanner.reports["sha256:other"] = found(SeverityCritical, "CVE-1", "CVE-2")
		h.scan("sha256:other")
		h.want(rep, "CVE-1 in app:1", "CVE-2 in other:1")
	})
}

func TestHighThenCriticalIsReported(t *testing.T) {
	reporting(t, func(h *harness, rep *fakeReporter) {
		h.scanner.reports["sha256:app"] = found(SeverityHigh, "CVE-1")
		h.start()
		h.scan("sha256:app")
		h.want(rep)
		h.scanner.reports["sha256:app"] = found(SeverityCritical, "CVE-1")
		h.scan("sha256:app")
		h.want(rep, "CVE-1 in app:1")
	})
}

func TestHeldBatchIsReportedLater(t *testing.T) {
	for name, hold := range map[string]func(h *harness, rep *fakeReporter, on bool){
		"a Migration lock": func(_ *harness, rep *fakeReporter, on bool) { rep.held = on },
		"a held queue":     func(h *harness, _ *fakeReporter, on bool) { h.gate.busy.Store(on) },
		"a failing record": func(_ *harness, rep *fakeReporter, on bool) {
			if rep.err = nil; on {
				rep.err = errBoom
			}
		},
	} {
		t.Run(name, func(t *testing.T) {
			reporting(t, func(h *harness, rep *fakeReporter) {
				if err := h.store.RecordScan(context.Background(), "sha256:app", "app:1", found(SeverityCritical, "CVE-1"), "db1", t0); err != nil {
					h.t.Fatal(err)
				}
				hold(h, rep, true)
				h.start()
				synctest.Wait()
				time.Sleep(5 * time.Minute)
				if h.unreported() != 1 {
					h.t.Fatal("stamped without a report")
				}
				rep.calls = nil
				hold(h, rep, false)
				time.Sleep(time.Minute)
				h.want(rep, "CVE-1 in app:1")
				if h.unreported() != 0 {
					h.t.Error("reported without a stamp")
				}
			})
		})
	}
}

func TestFailedReportRollsBackTheStamp(t *testing.T) {
	ctx := context.Background()
	h := newHarness(t)
	if err := h.store.RecordScan(ctx, "sha256:app", "app:1", found(SeverityCritical, "CVE-1"), "db1", t0); err != nil {
		t.Fatal(err)
	}
	rep := &fakeReporter{}
	err := h.store.ReportCritical(ctx, t0, func(tx *sql.Tx, cves, images []string) error {
		if err := rep.CriticalCVEs(ctx, tx, cves, images); err != nil {
			return err
		}
		return errBoom
	})
	var alerts int
	if qerr := h.store.db.QueryRow(`SELECT COUNT(*) FROM alerts`).Scan(&alerts); qerr != nil || err != errBoom || alerts != 0 || h.unreported() != 1 {
		t.Fatalf("err = %v, %d alerts, %d unreported (%v)", err, alerts, h.unreported(), qerr)
	}
}

func TestNoReporterStampsNothing(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := newHarness(t)
		h.enable()
		h.scanner.reports["sha256:app"] = found(SeverityCritical, "CVE-1")
		h.start()
		h.scan("sha256:app")
		if h.unreported() != 1 {
			t.Fatal("stamped with nobody to tell")
		}
	})
}
