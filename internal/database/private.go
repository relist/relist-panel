package database

import (
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

// keepPrivate closes the database's files to the host's other accounts. The
// database holds SSH keys, Variables and credentials as they are, while SQLite
// creates it readable by everyone. It runs on every open, so an Install from
// before it is repaired too.
//
// A mode that cannot be changed (another owner, a file system without modes)
// is logged: the panel worked there before.
func keepPrivate(databasePath string) error {
	// Made here, empty, so there is no moment when it is readable; SQLite
	// gives its journal the mode of the database. An existing file is not
	// opened: closing it would drop the locks this process has on it.
	f, err := os.OpenFile(databasePath, os.O_RDWR|os.O_CREATE|os.O_EXCL, 0o600)
	if err == nil {
		err = f.Close()
	}
	if err != nil && !errors.Is(err, fs.ErrExist) {
		return fmt.Errorf("create database file: %w", err)
	}
	restrictFiles(databasePath)
	return nil
}

// closeDirectory closes the data directory to the host's other accounts too:
// it is usually one dockerd made as a missing bind source, 0755, and Sources
// and Compose files lie in it. The directory keeps its group's rights. Whatever
// a Container binds from inside it is mounted by dockerd as root, which this
// does not stop.
//
// A directory that also holds what the panel did not make, a disk that other
// services use for one, stays open for them: only the Composes' own directories
// in it are closed, and the log says so at every start.
func closeDirectory(db *sql.DB, dir string) {
	info, err := os.Stat(dir)
	if err == nil && info.Mode().Perm()&0o007 == 0 {
		return
	}
	projects, err := legacyProjects(db)
	var foreign string
	if err == nil {
		foreign, err = foreignEntry(dir, projects)
	}
	if err != nil {
		log.Printf("warning: other accounts on this host may read %s: %v", dir, err)
		return
	}
	if foreign == "" {
		takeAway(dir, 0o007)
		return
	}
	for _, name := range append(projects, ".composes") {
		takeAway(filepath.Join(dir, name), 0o007)
	}
	log.Printf("warning: %s stays open to this host's other accounts, because it holds %q, which is not the panel's; give the panel a directory of its own (RELIST_DATA_DIR)", dir, foreign)
}

// legacyProjects are the names of the Project directories that hold Composes
// from before .composes (ADR-0011).
func legacyProjects(db *sql.DB) ([]string, error) {
	rows, err := db.Query("SELECT DISTINCT project_slug FROM composes WHERE identity_version = 0 AND project_slug != ''")
	if err != nil {
		return nil, fmt.Errorf("list the Project directories: %w", err)
	}
	defer rows.Close()
	var names []string
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			return nil, fmt.Errorf("list the Project directories: %w", err)
		}
		names = append(names, name)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list the Project directories: %w", err)
	}
	return names, nil
}

// foreignEntry is the first name in the data directory that is not the
// panel's, or "". The panel's own are panel.db, names with a leading dot, and
// the given Project directories. A disk of its own has a lost+found.
func foreignEntry(dir string, projects []string) (string, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return "", err
	}
	for _, entry := range entries {
		name := entry.Name()
		if name != "lost+found" && !strings.HasPrefix(name, ".") && !strings.HasPrefix(name, "panel.db") && !slices.Contains(projects, name) {
			return name, nil
		}
	}
	return "", nil
}

// restrictOpened does the same for the file SQLite opened, when that is another
// one: databasePath is a link to it, or has a ? or # in it, where SQLite ends
// the name. Its directory is not the panel's own, so it stays as it is.
func restrictOpened(db *sql.DB) error {
	var path string
	if err := db.QueryRow("SELECT file FROM pragma_database_list WHERE name = 'main'").Scan(&path); err != nil {
		return fmt.Errorf("find the database file: %w", err)
	}
	restrictFiles(path)
	return nil
}

// restrictFiles takes the database's files from everyone but their owner.
func restrictFiles(databasePath string) {
	for _, suffix := range []string{"", "-journal", "-wal", "-shm"} {
		takeAway(databasePath+suffix, 0o077)
	}
}

// takeAway removes the permission bits in mask from path, if it is there.
func takeAway(path string, mask fs.FileMode) {
	info, err := os.Stat(path)
	if errors.Is(err, fs.ErrNotExist) {
		return
	}
	if err == nil {
		if info.Mode().Perm()&mask == 0 {
			return
		}
		// Chmod takes setgid and the like from the same value.
		if err = os.Chmod(path, info.Mode()&^mask); err == nil {
			log.Printf("closed %s to this host's other accounts: mode %04o is now %04o", path, info.Mode().Perm(), info.Mode().Perm()&^mask)
		}
	}
	if err != nil {
		log.Printf("warning: other accounts on this host may read %s: %v", path, err)
	}
}
