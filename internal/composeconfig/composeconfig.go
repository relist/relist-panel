// Package composeconfig reads what `docker compose config` prints.
package composeconfig

import "bytes"

// Unescape turns the output of `docker compose config` back into the values
// Compose deploys. Config prints a file that can be interpolated again, so it
// doubles every $ in it: a bind of ./data$x is printed as ./data$$x, a path
// that is not the one dockerd mounts. What it cannot undo is a byte that is
// not UTF-8, which config prints as U+FFFD.
func Unescape(config []byte) []byte {
	return bytes.ReplaceAll(config, []byte("$$"), []byte("$"))
}
