package database

import (
	"bytes"
	"database/sql"
	"io/fs"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func modeOf(t *testing.T, path string) fs.FileMode {
	t.Helper()
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	return info.Mode()
}

func TestANewDatabaseIsPrivate(t *testing.T) {
	// As dockerd makes a missing bind source.
	dir := filepath.Join(t.TempDir(), "data")
	if err := os.Mkdir(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "panel.db")
	db, err := OpenAndMigrate(path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if got := modeOf(t, path).Perm(); got != 0o600 {
		t.Errorf("panel.db = %o, want 600", got)
	}
	if got := modeOf(t, dir).Perm(); got != 0o750 {
		t.Errorf("data directory = %o, want 750", got)
	}

	// The journal holds the same pages while a transaction is open.
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	if _, err := tx.Exec("INSERT INTO projects (name, description, created_at, updated_at) VALUES ('p', '', 1, 1)"); err != nil {
		t.Fatal(err)
	}
	if got := modeOf(t, path+"-journal").Perm(); got != 0o600 {
		t.Errorf("panel.db-journal = %o, want 600", got)
	}
}

// An Install from before the panel set these modes is repaired by its next
// start, with its data as it was.
func TestAnExistingDatabaseIsMadePrivate(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "data")
	path := filepath.Join(dir, "panel.db")
	db, err := OpenAndMigrate(path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("INSERT INTO projects (name, description, created_at, updated_at) VALUES ('kept', '', 1, 1)"); err != nil {
		t.Fatal(err)
	}
	db.Close()
	for name, mode := range map[string]fs.FileMode{path: 0o644, dir: 0o755 | fs.ModeSetgid} {
		if err := os.Chmod(name, mode); err != nil {
			t.Fatal(err)
		}
	}

	db, err = OpenAndMigrate(path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if got := modeOf(t, path).Perm(); got != 0o600 {
		t.Errorf("panel.db = %o, want 600", got)
	}
	if got := modeOf(t, dir); got.Perm() != 0o750 || got&fs.ModeSetgid == 0 {
		t.Errorf("data directory = %v, want 750 and its setgid bit", got)
	}
	var name string
	if err := db.QueryRow("SELECT name FROM projects").Scan(&name); err != nil || name != "kept" {
		t.Fatalf("project = %q, %v", name, err)
	}
}

func TestLeftoverJournalsAreMadePrivate(t *testing.T) {
	path := filepath.Join(t.TempDir(), "panel.db")
	for _, suffix := range []string{"", "-journal", "-wal", "-shm"} {
		if err := os.WriteFile(path+suffix, nil, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := keepPrivate(path); err != nil {
		t.Fatal(err)
	}
	for _, suffix := range []string{"", "-journal", "-wal", "-shm"} {
		if got := modeOf(t, path+suffix).Perm(); got != 0o600 {
			t.Errorf("panel.db%s = %o, want 600", suffix, got)
		}
	}
}

func captureLog(t *testing.T) *bytes.Buffer {
	t.Helper()
	var buf bytes.Buffer
	log.SetOutput(&buf)
	t.Cleanup(func() { log.SetOutput(os.Stderr) })
	return &buf
}

// The directory holds a Compose from before .composes, whose Project directory
// has any name, and what a disk of its own has.
func TestTheOwnDirectoryIsClosedAndTheLogSaysSo(t *testing.T) {
	dir, path := openedDirectory(t, "shop", ".composes", ".traefik", "lost+found")
	logged := captureLog(t)
	db, err := OpenAndMigrate(path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if got := modeOf(t, dir).Perm(); got != 0o750 {
		t.Errorf("data directory = %o, want 750", got)
	}
	if want := "closed " + dir + " to this host's other accounts: mode 0755 is now 0750"; !strings.Contains(logged.String(), want) {
		t.Errorf("log = %q, want %q", logged, want)
	}
}

// RELIST_DATA_DIR may be a disk that other services use: closing it would cut
// them off at every start of the panel.
func TestASharedDirectoryStaysOpen(t *testing.T) {
	dir, path := openedDirectory(t, "shop", ".composes", "media")
	for range 2 {
		logged := captureLog(t)
		db, err := OpenAndMigrate(path)
		if err != nil {
			t.Fatal(err)
		}
		db.Close()
		for name, want := range map[string]fs.FileMode{"": 0o755, "media": 0o755, ".composes": 0o750, "shop": 0o750, "panel.db": 0o600} {
			if got := modeOf(t, filepath.Join(dir, name)).Perm(); got != want {
				t.Errorf("%s = %o, want %o", filepath.Join(dir, name), got, want)
			}
		}
		if want := "warning: " + dir + " stays open to this host's other accounts, because it holds \"media\""; !strings.Contains(logged.String(), want) {
			t.Errorf("log = %q, want %q", logged, want)
		}
	}
}

// openedDirectory is the data directory of an Install with a Compose from
// before .composes in the Project shop, holding the named directories, all of
// them readable by everyone.
func openedDirectory(t *testing.T, names ...string) (dir, path string) {
	t.Helper()
	dir = filepath.Join(t.TempDir(), "data")
	path = filepath.Join(dir, "panel.db")
	db, err := OpenAndMigrate(path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`
		INSERT INTO projects (id, name, description, created_at, updated_at) VALUES (1, 'Shop', '', 1, 1);
		INSERT INTO environments (id, project_id, name, created_at) VALUES (1, 1, 'production', 1);
		INSERT INTO composes (environment_id, name, yaml_content, created_at, updated_at, project_slug, env_slug, identity_version)
			VALUES (1, 'web', '', 1, 1, 'shop', 'production', 0);`); err != nil {
		t.Fatal(err)
	}
	db.Close()
	for _, name := range names {
		if err := os.Mkdir(filepath.Join(dir, name), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range append(names, "") {
		if err := os.Chmod(filepath.Join(dir, name), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	return dir, path
}

// A data directory an operator already closed further stays that way.
func TestATighterDirectoryIsLeftAlone(t *testing.T) {
	dir := t.TempDir()
	if err := os.Chmod(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	db, err := OpenAndMigrate(filepath.Join(dir, "panel.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if got := modeOf(t, dir).Perm(); got != 0o700 {
		t.Errorf("data directory = %o, want 700", got)
	}
}

// What counts is the file SQLite opens: through a link, and under the part of
// a path it reads as its name when the data directory has a ? or # in it.
func TestTheFileSQLiteOpensIsPrivate(t *testing.T) {
	root := t.TempDir()
	if err := os.Mkdir(filepath.Join(root, "real"), 0o755); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(root, "panel.db")
	if err := os.Symlink(filepath.Join("real", "other.db"), link); err != nil {
		t.Fatal(err)
	}
	for path, opened := range map[string]string{
		link:                                   filepath.Join(root, "real", "other.db"),
		filepath.Join(root, "a#b", "panel.db"): filepath.Join(root, "a"),
	} {
		db, err := OpenAndMigrate(path)
		if err != nil {
			t.Fatal(err)
		}
		db.Close()
		if got := modeOf(t, opened).Perm(); got != 0o600 {
			t.Errorf("%s, opened for %s = %o, want 600", opened, path, got)
		}
	}
}

// Closing any other handle on the file drops the locks this process holds on
// it, so an existing database is never opened outside SQLite. Another process
// is asked, since those locks do not stop this one.
func TestKeepPrivateKeepsTheLocks(t *testing.T) {
	if path := os.Getenv("LOCKED_DATABASE"); path != "" {
		db, err := sql.Open("sqlite", path)
		if err != nil {
			t.Fatal(err)
		}
		defer db.Close()
		if _, err := db.Exec("BEGIN IMMEDIATE"); err == nil || !strings.Contains(err.Error(), "locked") {
			t.Fatalf("BEGIN IMMEDIATE = %v, want the database locked", err)
		}
		return
	}
	path := filepath.Join(t.TempDir(), "panel.db")
	db, err := OpenAndMigrate(path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	if _, err := tx.Exec("INSERT INTO projects (name, description, created_at, updated_at) VALUES ('p', '', 1, 1)"); err != nil {
		t.Fatal(err)
	}
	if err := keepPrivate(path); err != nil {
		t.Fatal(err)
	}
	other := exec.Command(os.Args[0], "-test.run=^"+t.Name()+"$")
	other.Env = append(os.Environ(), "LOCKED_DATABASE="+path)
	if out, err := other.CombinedOutput(); err != nil {
		t.Fatalf("another process: %v\n%s", err, out)
	}
}
