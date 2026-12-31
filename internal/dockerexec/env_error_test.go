package dockerexec

import (
	"bytes"
	"context"
	"io"
	"os/exec"
	"strings"
	"testing"

	"relist-panel/internal/composes"
	"relist-panel/internal/volumes"
)

// Compose reads the .env beside an included file, or a label_file, before the
// panel has checked where it leads, and quotes the line it cannot read.
func TestAnErrorQuotesNoLineOfAnEnvFile(t *testing.T) {
	for stderr, want := range map[string]string{
		`failed to read /c/1/src/.env: line 1: unexpected character "+" in variable name "k+SECRET=="`: "failed to read /c/1/src/.env: line 1: not a file of variables",
		"failed to read /c/1/src/.env: line 12: unterminated quoted value \"SECRET":                    "failed to read /c/1/src/.env: line 12: not a file of variables",
		"failed to read /c/1/src/.env: Invalid template: \"${SECRET\nSECRET\"":                         "failed to read /c/1/src/.env: not a file of variables",
		"level=warning msg=\"x\"\nfailed to read /c/.env: line 1: key cannot contain a space SECRET":   "level=warning msg=\"x\"\nfailed to read /c/.env: line 1: not a file of variables",
		"couldn't find env file: /c/1/src/x.env":                                                       "couldn't find env file: /c/1/src/x.env",
		"failed to solve: failed to read dockerfile: open Dockerfile: no such file":                    "failed to solve: failed to read dockerfile: open Dockerfile: no such file",
	} {
		original := command
		command = func(ctx context.Context, _ ...string) *exec.Cmd {
			return exec.CommandContext(ctx, "sh", "-c", `printf %s "$1" >&2; exit 1`, "sh", stderr)
		}
		_, err := run(context.Background(), composes.RunRequest{ProjectName: "p", ComposeFilePath: "/c.yml", EnvFilePath: "/.env"}, nil, "config")
		command = original
		if err == nil || !strings.HasSuffix(err.Error(), ": exit status 1: "+want) || strings.Contains(err.Error(), "SECRET") {
			t.Errorf("run: err = %v, want it to end in %q", err, want)
		}

		resolver := &VolumeResolver{runDocker: func(_ context.Context, _ []string, _ io.Reader, _, errOut io.Writer) error {
			_, _ = io.Copy(errOut, bytes.NewBufferString(stderr))
			return io.ErrUnexpectedEOF
		}}
		_, err = resolver.ComposeConfig(context.Background(), volumes.ComposeRef{})
		if err == nil || !strings.HasSuffix(err.Error(), ": "+want) || strings.Contains(err.Error(), "SECRET") {
			t.Errorf("volumes: err = %v, want it to end in %q", err, want)
		}
	}
}
