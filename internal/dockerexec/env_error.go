package dockerexec

import "regexp"

// envError is what Compose says of a file it cannot read as variables: its
// path, and then mostly the line it stopped at, in full. Compose ends with it,
// on a line of its own; in a build's output each line has the step's number
// before it, so a step that prints the same words is not taken for it.
var envError = regexp.MustCompile(`(?ms)^(failed to read /.*?): (line \d+: )?.*`)

// withoutEnvLines leaves that line out of stderr. Compose reads the .env
// beside an included file, and a label_file, before the Compose policy can
// check them (it reads what Compose resolved), so with a link in the Source
// the line could be another Project's secret or a key of the panel's own.
func withoutEnvLines(stderr string) string {
	return envError.ReplaceAllString(stderr, "$1: ${2}not a file of variables")
}
