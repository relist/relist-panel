package dockerexec

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"relist-panel/internal/composes"
)

// recordDir runs one Compose call and returns the directory it started in.
func recordDir(t *testing.T) string {
	t.Helper()
	original := command
	defer func() { command = original }()
	var started *exec.Cmd
	command = func(ctx context.Context, args ...string) *exec.Cmd {
		started = original(ctx, args...)
		started.Path, started.Args = "/bin/pwd", []string{"pwd"}
		return started
	}
	out, err := run(context.Background(), composes.RunRequest{ProjectName: "p", ComposeFilePath: "/c.yml", EnvFilePath: "/.env"}, nil, "config")
	if err != nil {
		t.Fatal(err)
	}
	if got := strings.TrimSpace(out); got != started.Dir {
		t.Fatalf("the CLI ran in %q, not in %q", got, started.Dir)
	}
	return started.Dir
}

// buildx and Compose take their own working directory for a path that is
// missing, and in the panel's image that would be /.
func TestTheCLIStartsInAnEmptyDirectory(t *testing.T) {
	t.Setenv("TMPDIR", t.TempDir())
	useNewWorkDir(t)

	dir := recordDir(t)
	if !filepath.IsAbs(dir) {
		t.Fatalf("dir = %q, want an absolute path", dir)
	}
	if entries, err := os.ReadDir(dir); err != nil || len(entries) != 0 {
		t.Fatalf("entries = %v, err = %v, want an empty directory", entries, err)
	}
	if info, err := os.Stat(dir); err != nil || info.Mode().Perm() != 0o700 {
		t.Fatalf("mode = %v, err = %v, want 0700", info.Mode(), err)
	}
	if again := recordDir(t); again != dir {
		t.Errorf("a second call ran in %q, want %q again", again, dir)
	}

	// Something cleaned the temp directory, or left a file there.
	if err := os.Remove(dir); err != nil {
		t.Fatal(err)
	}
	next := recordDir(t)
	if err := os.WriteFile(filepath.Join(next, "x"), nil, 0o600); err != nil {
		t.Fatal(err)
	}
	last := recordDir(t)
	if entries, err := os.ReadDir(last); err != nil || len(entries) != 0 {
		t.Fatalf("entries = %v, err = %v, want an empty directory", entries, err)
	}
}

// Without such a directory the CLI must not run in the panel's own.
func TestTheCLIDoesNotStartWithoutAnEmptyDirectory(t *testing.T) {
	t.Setenv("TMPDIR", filepath.Join(t.TempDir(), "missing"))
	useNewWorkDir(t)
	cmd := command(context.Background(), "version")
	cmd.Path, cmd.Args = "/bin/true", []string{"true"}
	if err := cmd.Run(); err == nil || !strings.Contains(err.Error(), "directory for the docker CLI") {
		t.Fatalf("err = %v, want it to say the directory is missing", err)
	}
}

func useNewWorkDir(t *testing.T) {
	old := cliDir.path
	cliDir.path = ""
	t.Cleanup(func() { cliDir.path = old })
}
