package vulnscan

import (
	"context"
	"database/sql"
	"time"
)

// Reporter tells the Admins of new Critical CVEs. Held is asked before the
// transaction CriticalCVEs is called in.
type Reporter interface {
	Held(ctx context.Context) bool
	CriticalCVEs(ctx context.Context, tx *sql.Tx, cves, images []string) error
}

// The CVEs that have a Critical finding now and were never reported. One known
// as High before is among them once it is rated Critical.
const unreportedCVEs = ` FROM image_findings f JOIN vulnerability_first_seen v ON v.vuln_id = f.vuln_id
	WHERE f.severity = 'CRITICAL' AND v.notified_at IS NULL`

// ReportCritical calls raise once with every Critical CVE not reported yet and
// the Images it is in, both sorted, and stamps those CVEs in raise's
// transaction. With none, raise is not called.
func (s *Store) ReportCritical(ctx context.Context, now time.Time, raise func(tx *sql.Tx, cves, images []string) error) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	cves, err := texts(ctx, tx, `SELECT DISTINCT f.vuln_id`+unreportedCVEs+` ORDER BY 1`)
	if err != nil || len(cves) == 0 {
		return err
	}
	images, err := texts(ctx, tx, `SELECT DISTINCT s.image_ref FROM image_scans s WHERE s.image_id IN (SELECT f.image_id`+unreportedCVEs+`) ORDER BY 1`)
	if err != nil {
		return err
	}
	if err := raise(tx, cves, images); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE vulnerability_first_seen SET notified_at = ? WHERE vuln_id IN (SELECT f.vuln_id`+unreportedCVEs+`)`, now.Unix()); err != nil {
		return err
	}
	return tx.Commit()
}

func texts(ctx context.Context, tx *sql.Tx, query string) ([]string, error) {
	rows, err := tx.QueryContext(ctx, query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var text string
		if err := rows.Scan(&text); err != nil {
			return nil, err
		}
		out = append(out, text)
	}
	return out, rows.Err()
}

// report tells the Reporter what the scans since the last report found. False
// means it could not, and must be tried again: a lock is on, a Deployment
// runs, or the database refused.
func (s *Service) report(ctx context.Context) bool {
	if s.d.Reporter == nil {
		return true
	}
	// As claim does: a Panel update that holds the queue and then waits in
	// WaitIdle sees this, or this sees the hold.
	s.working.Store(true)
	defer s.working.Store(false)
	// Held reads the database, whose one connection the transaction takes.
	if s.d.Gate.Busy() || s.d.Reporter.Held(ctx) {
		return false
	}
	err := s.d.Store.ReportCritical(ctx, s.d.Now(), func(tx *sql.Tx, cves, images []string) error {
		return s.d.Reporter.CriticalCVEs(ctx, tx, cves, images)
	})
	if err != nil && ctx.Err() == nil {
		logf("report new Critical CVEs: %v", err)
	}
	return err == nil
}
