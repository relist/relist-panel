package database

import (
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
)

// keepPrivate closes the database, and the data directory it lies in, to the
// host's other accounts. The database holds SSH keys, Variables and
// credentials as they are, while SQLite creates it readable by everyone, and
// the data directory is usually one dockerd made as a missing bind source,
// 0755. It runs on every open, so an Install from before it is repaired too.
//
// The directory keeps its group's rights. Whatever a Container binds from
// inside it is mounted by dockerd as root, which this does not stop.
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
	takeAway(filepath.Dir(databasePath), 0o007)
	return nil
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
		err = os.Chmod(path, info.Mode()&^mask)
	}
	if err != nil {
		log.Printf("warning: other accounts on this host may read %s: %v", path, err)
	}
}
