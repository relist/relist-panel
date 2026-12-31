package policy

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// put writes a file, and its directory, under the Compose directory.
func (f fixture) put(t *testing.T, name, content string) {
	t.Helper()
	path := filepath.Join(f.dir, name)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

// link makes name under the Compose directory a link to target.
func (f fixture) link(t *testing.T, target, name string) {
	t.Helper()
	path := filepath.Join(f.dir, name)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(target, path); err != nil {
		t.Fatal(err)
	}
}

// checkStored checks the saved YAML next to a config with nothing to refuse,
// and wants no violation, or one with want in its message.
func (f fixture) checkStored(t *testing.T, name, stored, want string) {
	t.Helper()
	violations, err := Check(config(t, map[string]any{"image": "nginx"}, nil), stored, f.rules)
	if err != nil {
		t.Errorf("%s: %v", name, err)
		return
	}
	if want == "" && len(violations) != 0 || want != "" && (len(violations) != 1 || !strings.Contains(violations[0].Message, want)) {
		t.Errorf("%s: violations = %+v, want %q", name, violations, want)
	}
}

const (
	otherYAML = "services: {other: {image: other, environment: {TOKEN: other}}}\n"
	plainYAML = "services: {a: {image: a}}\n"
)

// outside is another Compose's directory with its deployed file and .env.
func (f fixture) outside(t *testing.T) {
	t.Helper()
	f.put(t, "../2/docker-compose.yml", otherYAML)
	f.put(t, "../2/.env", "TOKEN=other\n")
}

// Compose follows a link when it opens an included file, an env_file or a
// project_directory, and whoever pushes to the Source can put one there.
func TestAnIncludeThroughALinkIsCheckedWhereItLeads(t *testing.T) {
	f := newFixture(t)
	f.outside(t)
	f.put(t, "src/a.yml", plainYAML)
	f.put(t, "src/vars", "A=1\n")
	f.put(t, ".ssh/key", plainYAML)
	f.link(t, "../../2/docker-compose.yml", "src/out.yml")
	f.link(t, "../../2", "src/outdir")
	f.link(t, "../../2/.env", "src/out.env")
	f.link(t, "../.ssh/key", "src/key.yml")
	f.link(t, "/no/such/place", "src/dead.yml")
	f.link(t, "a.yml", "src/in.yml")
	f.link(t, "vars", "src/in.env")
	f.put(t, "src/nested.yml", "include: [out.yml]\n")
	f.put(t, "src/nestedenv.yml", "include: [{path: a.yml, env_file: out.env}]\n")
	f.put(t, "src/base.yml", "services: {web: {extends: {file: out.yml, service: other}}}\n")
	f.put(t, "src/good.yml", "include: [{path: in.yml, env_file: in.env}]\nservices: {web: {extends: {file: in.yml, service: a}}}\n")

	const out = "leads outside the Compose directory"
	for stored, want := range map[string]string{
		"include: [src/out.yml]":                                               out,
		"include: [src/outdir/docker-compose.yml]":                             out,
		"include: [{path: [src/a.yml, src/out.yml]}]":                          out,
		"services: {web: {extends: {file: src/out.yml, service: other}}}":      out,
		"include: [src/nested.yml]":                                            out,
		"include: [src/base.yml]":                                              out,
		"services: {web: {extends: {file: src/base.yml, service: web}}}":       out,
		"include: [{path: src/a.yml, env_file: src/out.env}]":                  out,
		"include: [{path: src/a.yml, env_file: [src/vars, src/out.env]}]":      out,
		"include: [src/nestedenv.yml]":                                         out,
		"include: [{path: src/a.yml, project_directory: src/outdir}]":          out,
		"include: [src/key.yml]":                                               "own files",
		"include: [src/dead.yml]":                                              "cannot follow",
		"include: [src/good.yml]":                                              "",
		"include: [{path: src/in.yml, env_file: src/in.env}]":                  "",
		"include: [{path: src/a.yml, env_file: .env, project_directory: src}]": "",
		"services: {web: {extends: {file: src/good.yml, service: web}}}":       "",
	} {
		f.checkStored(t, stored, stored, want)
	}
}

// With no env_file Compose reads the .env beside the included file, or the
// one in its project_directory, without being asked.
func TestTheEnvBesideAnIncludedFileIsChecked(t *testing.T) {
	f := newFixture(t)
	f.outside(t)
	for _, app := range []string{"out", "own", "gone", "dir", "none"} {
		f.put(t, "src/"+app+"/compose.yml", plainYAML)
	}
	f.link(t, "../../../2/.env", "src/out/.env")
	f.put(t, "src/own/.env", "A=1\n")
	f.link(t, "/no/such/place", "src/gone/.env")
	f.link(t, "../../../2", "src/dir/.env")
	f.put(t, "src/nested.yml", "include: [out/compose.yml]\n")

	const out = "out/compose.yml's .env leads outside the Compose directory"
	for stored, want := range map[string]string{
		"include: [src/out/compose.yml]":                                       out,
		"include: [{path: src/out/compose.yml, env_file: []}]":                 out,
		"include: [src/nested.yml]":                                            out,
		"include: [{path: src/own/compose.yml, project_directory: src/out}]":   "own/compose.yml's .env leads outside",
		"include: [{path: src/out/compose.yml, env_file: src/own/.env}]":       "",
		"include: [{path: src/out/compose.yml, project_directory: src/own}]":   "",
		"include: [src/own/compose.yml]":                                       "",
		"include: [src/gone/compose.yml]":                                      "",
		"include: [src/dir/compose.yml]":                                       "",
		"include: [src/none/compose.yml]":                                      "",
		"services: {web: {extends: {file: src/out/compose.yml, service: a}}}":  "",
		"include: [{path: src/none/compose.yml, project_directory: src/nope}]": "",
	} {
		f.checkStored(t, stored, stored, want)
	}
}

// What an included file names is relative to the entry's project_directory,
// or to the directory of its first file, whichever file of the entry it is in.
func TestAnIncludedFileIsReadFromItsProjectDirectory(t *testing.T) {
	f := newFixture(t)
	f.outside(t)
	f.put(t, "src/a.yml", plainYAML)
	f.put(t, "src/sub/a.yml", plainYAML)
	f.put(t, "src/sub/more.yml", "services: {b: {extends: {file: x.yml, service: other}}}\n")
	f.link(t, "../../2/docker-compose.yml", "src/x.yml")
	f.put(t, "src/sub/x.yml", otherYAML)

	f.checkStored(t, "second file", "include: [{path: [src/a.yml, src/sub/more.yml]}]", "leads outside")
	f.checkStored(t, "project_directory", "include: [{path: src/sub/more.yml, project_directory: src}]", "leads outside")
	f.checkStored(t, "first file", "include: [src/sub/more.yml]", "")
	f.checkStored(t, "both", "include: [src/sub/more.yml, {path: src/sub/more.yml, project_directory: src}]", "leads outside")
	f.checkStored(t, "extends", "services: {b: {extends: {file: src/sub/more.yml, service: b}}}", "")
}

// Only the saved YAML has its src/ paths moved to the Deployment's own copy
// of the Source: a file included from outside src/ still names the tree itself.
func TestAnIncludeIsReadInTheDeploymentsOwnCopy(t *testing.T) {
	f := newFixture(t)
	f.outside(t)
	f.rules.SourceCopy = filepath.Join(f.dir, ".deployment-sources", "source-a")
	copied := ".deployment-sources/source-a/src/"
	f.put(t, "src/a.yml", plainYAML)
	f.link(t, "../../../../2/docker-compose.yml", copied+"a.yml")
	f.link(t, "../../2/docker-compose.yml", "src/tree.yml")
	f.put(t, copied+"tree.yml", plainYAML)
	f.put(t, copied+"nested.yml", "include: [a.yml]\n")
	f.put(t, "infra.yml", "include: [src/tree.yml]\n")

	f.checkStored(t, "copy", "include: [src/a.yml]", "leads outside")
	f.checkStored(t, "nested in the copy", "include: [src/nested.yml]", "leads outside")
	f.checkStored(t, "tree, saved YAML", "include: [src/tree.yml]", "")
	f.checkStored(t, "tree, from outside src", "include: [infra.yml]", "leads outside")
}

// Compose merges every YAML document in a file.
func TestEveryDocumentOfAnIncludedFileIsRead(t *testing.T) {
	f := newFixture(t)
	second := "services: {b: {extends: {file: ../../2/docker-compose.yml, service: other}}}\n"
	f.put(t, "src/two.yml", plainYAML+"---\n"+second)
	f.put(t, "src/late.yml", "---\n---\n# nothing\n---\n"+second)
	f.put(t, "src/broken.yml", plainYAML+"---\nservices: [\n")
	f.put(t, "src/fine.yml", plainYAML+"---\nservices: {b: {image: b}}\n...\n")
	f.checkStored(t, "second", "include: [src/two.yml]", "is outside the Compose directory")
	f.checkStored(t, "after empty ones", "include: [src/late.yml]", "is outside the Compose directory")
	f.checkStored(t, "not YAML", "include: [src/broken.yml]", "cannot be read")
	f.checkStored(t, "fine", "include: [src/fine.yml]", "")
	f.checkStored(t, "saved", plainYAML+"---\ninclude: [/etc/x.yml]\n", "is outside the Compose directory")
}

// Compose takes an include's keys in any case, and some addresses with no
// :// in them.
func TestAnIncludeTheCheckCannotReadIsRefused(t *testing.T) {
	f := newFixture(t)
	f.put(t, "src/a.yml", plainYAML)
	f.put(t, "src/github.com/x/a.yml", "services: {a: {extends: {file: b.yml, service: b}}}\n")
	for stored, want := range map[string]string{
		"include: [{path: src/a.yml, ENV_FILE: /etc/passwd}]":                   "include ENV_FILE is not a key",
		"include: [{path: src/a.yml, Project_Directory: /etc}]":                 "include Project_Directory is not a key",
		"include: [2026-01-01]":                                                 "cannot read",
		"include: [{path: [2026-01-01]}]":                                       "cannot read",
		"include: [{path: src/a.yml, env_file: {a: b}}]":                        "cannot read",
		"include: [{path: src/a.yml, project_directory: [src, /etc]}]":          "cannot read",
		"include: [[src/a.yml]]":                                                "cannot read",
		"services: {a: {extends: {file: 2026-01-01, service: a}}}":              "cannot read",
		"include: [github.com/x/y]":                                             "fetched from elsewhere",
		"include: ['me@example.com:x/../..']":                                   "fetched from elsewhere",
		"include: [github.com/../src/a.yml]":                                    "fetched from elsewhere",
		"services: {a: {extends: {file: src/a.yml, service: a, 1: b}}}":         "cannot read",
		"services: {a: {extends: [src/a.yml]}}":                                 "cannot read",
		"include: ['me@example.com:x/y.git']":                                   "fetched from elsewhere",
		"services: {a: {extends: {file: github.com/x/y, service: a}}}":          "fetched from elsewhere",
		"services: {a: {extends: {file: ./github.com/x/a.yml, service: a}}}":    "fetched from elsewhere",
		"services: {a: {extends: {file: './me@example.com:x/a', service: a}}}":  "fetched from elsewhere",
		"include: [{path: src/a.yml, env_file: null, project_directory: null}]": "",
		"services: {a: {extends: {service: b}}, b: {image: b}, c: null}":        "",
	} {
		f.checkStored(t, stored, stored, want)
	}
}

// Files deeper than the check follows need an approval. One that names itself
// again, as an extends may, is read once.
func TestAnIncludeDeeperThanTheCheckFollowsIsRefused(t *testing.T) {
	f := newFixture(t)
	for i := 2; i <= 9; i++ {
		f.put(t, fmt.Sprintf("src/%d.yml", i), fmt.Sprintf("include: [%d.yml]\n", i+1))
	}
	f.put(t, "src/10.yml", plainYAML)
	f.checkStored(t, "nine files", "include: [src/2.yml]", "deeper than")
	f.checkStored(t, "eight files", "include: [src/3.yml]", "")

	f.put(t, "src/self.yml", "services:\n  a: {extends: {file: self.yml, service: b}}\n  b: {extends: {file: ../src/x.yml, service: b}}\n")
	f.put(t, "src/same.yml", "services:\n  a: {extends: {file: same.yml, service: b}}\n  b: {image: b}\n")
	f.checkStored(t, "itself", "include: [src/same.yml]", "")
	f.checkStored(t, "itself, and out", "include: [src/self.yml]", "is outside the Compose directory")
}

// Compose takes a leading ~ in what an extended file extends for its home
// directory, and ~/../ leads from there to any file. Only the check would look
// for a directory named ~.
func TestAHomeDirectoryIsNotAPathInTheCompose(t *testing.T) {
	f := newFixture(t)
	f.put(t, "~/x.yml", plainYAML)
	f.put(t, "src/~/x.yml", plainYAML)
	for _, path := range []string{"~", "~/x.yml", "~/../x.yml", "~/../../etc/x.yml", "./~/x.yml", "../src/~/x.yml"} {
		want := "home directory"
		if strings.HasPrefix(path, "../") {
			want = "is outside the Compose directory"
		}
		f.put(t, "src/mid.yml", "services: {m: {extends: {file: '"+path+"', service: a}}}\n")
		f.checkStored(t, "nested "+path, "services: {web: {extends: {file: src/mid.yml, service: m}}}", want)
		f.checkStored(t, "saved "+path, "services: {web: {extends: {file: '"+path+"', service: a}}}", want)
		f.checkStored(t, "include "+path, "include: ['"+path+"']", want)
	}
	f.checkStored(t, "a ~ further on", "include: [src/~/x.yml]", "")
	f.put(t, "src/a~.yml", plainYAML)
	f.checkStored(t, "a ~ in a name", "include: [src/a~.yml]", "")
}

// Compose has read every file by the time the check runs, so one that is not
// where the check looks for it was read from another place.
func TestAFileTheCheckDoesNotFindIsRefused(t *testing.T) {
	f := newFixture(t)
	f.put(t, "src/nested.yml", "include: [gone.yml]\n")
	f.put(t, "src/dir/x", "")
	for _, stored := range []string{
		"include: [src/gone.yml]",
		"include: [src/nested.yml]",
		"include: [src/dir]",
		"services: {web: {extends: {file: src/gone.yml, service: a}}}",
	} {
		f.checkStored(t, stored, stored, "is not a file the policy can read")
	}

	// Compose leaves out the include of a file it only extends.
	const extends = "services: {web: {extends: {file: src/base.yml, service: a}}}"
	f.put(t, "src/base.yml", "include: [gone.yml, nested.yml]\n"+plainYAML)
	f.checkStored(t, "an include that Compose does not read", extends, "")
	f.checkStored(t, "and one that it does", "include: [src/nested.yml]\n"+extends, "is not a file the policy can read")
	f.put(t, "src/base.yml", "include: [/etc/x.yml]\n"+plainYAML)
	f.checkStored(t, "outside", extends, "is outside the Compose directory")
}
