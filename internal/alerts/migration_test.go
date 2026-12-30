package alerts

import (
	"database/sql"
	"path/filepath"
	"testing"

	"github.com/pressly/goose/v3"

	"relist-panel/internal/migrations"
)

// A panel upgraded to this version must not announce the Critical CVEs its
// Vulnerabilities page already shows, while a CVE known as High must still be
// announced once it becomes Critical.
func TestMigrationStampsOnlyCriticalCVEs(t *testing.T) {
	db, err := sql.Open("sqlite", "file:"+filepath.Join(t.TempDir(), "panel.db")+"?_pragma=foreign_keys(1)")
	must(t, err)
	db.SetMaxOpenConns(1)
	t.Cleanup(func() { db.Close() })
	goose.SetBaseFS(migrations.FS)
	must(t, goose.SetDialect("sqlite3"))
	must(t, goose.UpTo(db, ".", 60))
	_, err = db.Exec(`
INSERT INTO image_scans (image_id, image_ref, attempted_at) VALUES ('img', 'web:1', 1);
INSERT INTO image_findings (image_id, vuln_id, pkg_name, installed_version, severity)
  VALUES ('img', 'CVE-1', 'a', '1', 'CRITICAL'), ('img', 'CVE-2', 'b', '1', 'HIGH');
INSERT INTO vulnerability_first_seen (vuln_id, first_seen_at) VALUES ('CVE-1', 1), ('CVE-2', 1), ('CVE-3', 1);`)
	must(t, err)
	must(t, goose.UpTo(db, ".", 61))
	for id, want := range map[string]bool{"CVE-1": true, "CVE-2": false, "CVE-3": false} {
		var at sql.NullInt64
		must(t, db.QueryRow(`SELECT notified_at FROM vulnerability_first_seen WHERE vuln_id = ?`, id).Scan(&at))
		if at.Valid != want {
			t.Errorf("%s: notified_at set = %v, want %v", id, at.Valid, want)
		}
	}
	must(t, goose.DownTo(db, ".", 60))
	must(t, goose.UpTo(db, ".", 61))
}
