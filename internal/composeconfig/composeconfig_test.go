package composeconfig

import (
	"encoding/base64"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestUnescape(t *testing.T) {
	for in, want := range map[string]string{
		`{"a":"b"}`:               `{"a":"b"}`,
		`{"a$$b":"c$$d"}`:         `{"a$b":"c$d"}`,
		`{"a":"$$$$x $$"}`:        `{"a":"$$x $"}`,
		`{"a":"/x/li$$nk/$${B}"}`: `{"a":"/x/li$nk/${B}"}`,
	} {
		if got := string(Unescape([]byte(in))); got != want {
			t.Errorf("Unescape(%s) = %s, want %s", in, got, want)
		}
	}
}

// printed is what Compose itself prints for a file with this YAML in dir: the
// contract Unescape is held to. Config needs the CLI, not a Docker daemon.
func printed(t *testing.T, dir, yaml string) []byte {
	t.Helper()
	docker, err := exec.LookPath("docker")
	if err != nil {
		t.Skip("Docker CLI unavailable")
	}
	if err := exec.Command(docker, "compose", "version").Run(); err != nil {
		t.Skip("Docker Compose CLI unavailable")
	}
	file := filepath.Join(dir, "docker-compose.yml")
	if err := os.WriteFile(file, []byte(yaml), 0o600); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command(docker, "compose", "-p", "unescape", "-f", file, "--profile", "*", "config", "--format", "json", "--no-env-resolution")
	cmd.Env = []string{"PATH=" + os.Getenv("PATH"), "HOME=" + os.Getenv("HOME"), "DOCKER_HOST=unix:///nonexistent.sock"}
	out, err := cmd.Output()
	if err != nil {
		t.Fatalf("compose config: %v", err)
	}
	return out
}

// What Unescape answers is the path on the disk.
func TestUnescapeMatchesCompose(t *testing.T) {
	dir := t.TempDir()
	out := printed(t, dir, "services:\n  web:\n    image: nginx\n    volumes:\n      - ./one$$x:/one\n      - ./two$$$$x:/two\n")
	var config struct {
		Services map[string]struct {
			Volumes []struct{ Source string }
		}
	}
	if err := json.Unmarshal(Unescape(out), &config); err != nil {
		t.Fatal(err)
	}
	volumes := config.Services["web"].Volumes
	if len(volumes) != 2 || volumes[0].Source != filepath.Join(dir, "one$x") || volumes[1].Source != filepath.Join(dir, "two$$x") {
		t.Fatalf("volumes = %+v", volumes)
	}
}

// The policy refuses a path with U+FFFD in it because this is how Compose
// prints a name that is not UTF-8.
func TestComposePrintsALostByteAsAReplacementCharacter(t *testing.T) {
	dir := t.TempDir()
	name := base64.StdEncoding.EncodeToString([]byte("a\xffb"))
	out := printed(t, dir, "services:\n  web:\n    image: nginx\n    env_file: [!!binary "+name+"]\n")
	var config struct {
		Services map[string]struct {
			EnvFile []struct{ Path string } `json:"env_file"`
		}
	}
	if err := json.Unmarshal(Unescape(out), &config); err != nil {
		t.Fatal(err)
	}
	files := config.Services["web"].EnvFile
	if len(files) != 1 || files[0].Path != filepath.Join(dir, "a\uFFFDb") {
		t.Fatalf("env files = %+v", files)
	}
}
