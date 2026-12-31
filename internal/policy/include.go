package policy

import (
	"errors"
	"fmt"
	"io"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"gopkg.in/yaml.v3"
)

// maxIncludeDepth bounds how many files deep include and extends are
// followed; what lies deeper is a violation.
const maxIncludeDepth = 8

// origin is where a file that names others was read: dir is what its paths
// are relative to, depth is 0 for the YAML as saved. Compose leaves out the
// include of a file it only extends: extended is such a file, and unread is
// what its include leads to.
type origin struct {
	dir      string
	depth    int
	extended bool
	unread   bool
}

// stored checks include and extends in the YAML as saved: config merges
// them away, and a file outside the Compose directory is read on the host.
func (c *checker) stored(content string) error {
	return c.storedFile(content, origin{dir: c.rules.ComposeDir})
}

// storedFile checks each YAML document in content, since Compose merges them
// all.
func (c *checker) storedFile(content string, from origin) error {
	decoder := yaml.NewDecoder(strings.NewReader(content))
	for {
		var doc struct {
			Include  []any                     `yaml:"include"`
			Services map[string]map[string]any `yaml:"services"`
		}
		if err := decoder.Decode(&doc); errors.Is(err, io.EOF) {
			return nil
		} else if err != nil {
			return fmt.Errorf("read compose yaml: %w", err)
		}
		for _, entry := range doc.Include {
			c.include(entry, from)
		}
		for _, name := range slices.Sorted(maps.Keys(doc.Services)) {
			path, ok := extendsFile(doc.Services[name]["extends"])
			if !ok {
				c.add(name, "extends is something the policy cannot read")
				continue
			}
			if path == "" {
				continue
			}
			if full, ok := c.locate(name, "extends", path, from); ok {
				// What an extended file names is relative to its own directory.
				c.follow(name, "extends "+path, full, origin{dir: filepath.Dir(full), depth: from.depth + 1, extended: true, unread: from.unread})
			}
		}
	}
}

// include checks one entry of an include the way Compose loads it: every file
// in path is relative to from, and what these files name themselves is
// relative to the entry's project_directory, or to the directory of the first
// file when it has none.
func (c *checker) include(entry any, from origin) {
	fields, ok := entry.(map[string]any)
	if path, short := entry.(string); short {
		fields, ok = map[string]any{"path": path}, true
	}
	paths, pathsOK := texts(fields["path"])
	envFiles, envOK := texts(fields["env_file"])
	project, projectOK := fields["project_directory"].(string)
	if !ok || !pathsOK || !envOK || !projectOK && fields["project_directory"] != nil {
		c.add(orTop(""), "an include is something the policy cannot read")
		return
	}
	for _, key := range slices.Sorted(maps.Keys(fields)) {
		// Compose takes ENV_FILE for env_file as well.
		if !slices.Contains([]string{"path", "env_file", "project_directory"}, key) {
			c.add(orTop(""), "include %s is not a key the policy knows", key)
			return
		}
	}

	inner := origin{depth: from.depth + 1, unread: from.extended || from.unread}
	if project != "" {
		if inner.dir, ok = c.locate("", "include project_directory", project, from); !ok {
			return
		}
	}
	for _, path := range envFiles {
		c.locate("", "include env_file", path, from)
	}
	files := map[string]string{}
	for _, path := range paths {
		full, ok := c.locate("", "include", path, from)
		if !ok {
			return
		}
		files[path] = full
		if inner.dir == "" {
			inner.dir = filepath.Dir(full)
		}
	}
	if len(paths) > 0 && len(envFiles) == 0 {
		// Compose reads this one without being asked, when it is there.
		env := filepath.Join(inner.dir, ".env")
		if info, err := os.Stat(env); err == nil && !info.IsDir() {
			c.opened("", "include "+paths[0]+"'s .env", env)
		}
	}
	for _, path := range paths {
		c.follow("", "include "+path, files[path], inner)
	}
}

// extendsFile is the file an extends names, empty when it names a service of
// its own file.
func extendsFile(extends any) (string, bool) {
	switch v := extends.(type) {
	case nil, string:
		return "", true
	case map[string]any:
		file, ok := v["file"].(string)
		return file, ok || v["file"] == nil
	}
	return "", false
}

// texts is value as a list of strings: a string, a list of them, or nothing.
func texts(value any) ([]string, bool) {
	switch v := value.(type) {
	case nil:
		return nil, true
	case string:
		return []string{v}, true
	case []any:
		out := make([]string, len(v))
		for i, item := range v {
			text, ok := item.(string)
			if !ok {
				return nil, false
			}
			out[i] = text
		}
		return out, true
	}
	return nil, false
}

// locate checks a path that include or extends names and answers where it is
// read. In the YAML as saved a Deployment has moved the paths under src/ to
// its own copy of the Source; what a file names itself is left as it is.
func (c *checker) locate(service, what, path string, from origin) (string, bool) {
	if !c.reference(service, what, path) {
		return "", false
	}
	full := filepath.Join(from.dir, path)
	if from.depth == 0 && c.rules.SourceCopy != "" {
		if rel, err := filepath.Rel(c.rules.ComposeDir, full); err == nil && (rel == "src" || strings.HasPrefix(rel, "src/")) {
			full = filepath.Join(c.rules.SourceCopy, rel)
		}
	}
	return full, c.opened(service, what+" "+path, full)
}

// address matches what Compose fetches with git though it has no :// in it.
var address = regexp.MustCompile(`^(github\.com/|git@|[a-zA-Z0-9_-]+@[a-zA-Z0-9.-]+:)`)

// reference allows a path relative to the Compose directory that stays in
// it and holds no variable. An address, and the ~ that Compose takes for a home
// directory in what an extended file extends, are looked for in the path
// cleaned too: Compose drops the ./ of an extends file before it looks at what
// that file extends in turn.
func (c *checker) reference(service, what, path string) bool {
	clean := filepath.Clean(path)
	switch {
	case strings.Contains(path, "://"), address.MatchString(path), address.MatchString(clean):
		c.add(orTop(service), "%s %s is fetched from elsewhere", what, path)
	case strings.Contains(path, "$"):
		c.add(orTop(service), "%s %s uses a variable", what, path)
	case strings.HasPrefix(path+"/", "~/"), strings.HasPrefix(clean+"/", "~/"):
		c.add(orTop(service), "%s %s is in a home directory", what, path)
	case isAbs(path) || clean == ".." || strings.HasPrefix(clean, "../"):
		c.add(orTop(service), "%s %s is outside the Compose directory", what, path)
	default:
		return true
	}
	return false
}

// opened checks where path really is once the kernel has followed its links,
// since Compose opens it on the host.
func (c *checker) opened(service, what, path string) bool {
	real, ok := resolveStrict(path)
	switch {
	case !ok:
		c.add(orTop(service), "%s goes through a link the panel cannot follow", what)
	case !withinAny(real, c.paths.composeDir):
		c.add(orTop(service), "%s leads outside the Compose directory", what)
	case withinAny(real, c.paths.private):
		c.add(orTop(service), "%s is the panel's own files", what)
	default:
		return true
	}
	return false
}

// followed is a file that follow has been through, and how.
type followed struct {
	file, dir string
	unread    bool
}

// follow checks what a file that passed names itself, relative to inner.dir:
// Compose reads that on the host too.
func (c *checker) follow(service, what, file string, inner origin) {
	// An extends may name its own file, and two entries the same one.
	seen := followed{resolve(file), resolve(inner.dir), inner.unread}
	if c.followed[seen] {
		return
	}
	if inner.depth > maxIncludeDepth {
		c.add(orTop(service), "%s is deeper than the %d files the policy follows", what, maxIncludeDepth)
		return
	}
	c.followed[seen] = true
	content, err := os.ReadFile(file)
	if inner.unread && errors.Is(err, os.ErrNotExist) {
		return
	}
	if err != nil {
		// Compose has read it by now, so it did so somewhere else.
		c.add(orTop(service), "%s is not a file the policy can read", what)
		return
	}
	if err := c.storedFile(string(content), inner); err != nil {
		c.add(orTop(service), "%s cannot be read", what)
	}
}

func orTop(service string) string {
	if service == "" {
		return "(file)"
	}
	return service
}
