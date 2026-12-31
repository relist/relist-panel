package dockerexec

import (
	"fmt"
	"os"
	"sync"
)

// cliDir is the directory the docker CLI runs in. Compose and buildx take
// their working directory for a path that is missing: an empty build context,
// an empty config, and the cwd:// of a policy file that a Source brings beside
// its Dockerfile. In the panel's image the panel's own is /, with the data
// directory in it, and dockerd would take it for the host's /.
var cliDir struct {
	sync.Mutex
	path string
}

// emptyDir is cliDir's path. It makes a new directory when the last one is
// gone, as when something cleaned the temp directory, or is no longer empty.
func emptyDir() (string, error) {
	cliDir.Lock()
	defer cliDir.Unlock()
	if cliDir.path != "" {
		if entries, err := os.ReadDir(cliDir.path); err == nil && len(entries) == 0 {
			return cliDir.path, nil
		}
	}
	path, err := os.MkdirTemp("", "relist-cli-")
	if err != nil {
		return "", fmt.Errorf("make an empty directory for the docker CLI: %w", err)
	}
	cliDir.path = path
	return path, nil
}
