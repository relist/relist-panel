package policy

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"unicode/utf8"

	"golang.org/x/text/unicode/norm"
)

// paths answers where a host path really is and whether it may be used.
type paths struct {
	composeDir []string // as written and with symlinks resolved
	roots      []string // composeDir plus the bind roots, both ways
	private    []string // a Source's git key, refused to every kind of path
	sourceCopy []string // this Deployment's private Source copy, both ways
}

func newPaths(r Rules) *paths {
	p := &paths{}
	for _, dir := range both(r.ComposeDir) {
		p.composeDir = append(p.composeDir, dir)
		// A Source's git key lives in .ssh (sources.git).
		p.private = append(p.private, filepath.Join(dir, ".ssh"))
	}
	p.roots = append(p.roots, p.composeDir...)
	for _, root := range r.Roots {
		p.roots = append(p.roots, both(root)...)
	}
	if r.SourceCopy != "" {
		p.sourceCopy = both(r.SourceCopy)
	}
	return p
}

// panelOwned reports whether path is a file the panel keeps in the Compose
// directory (anything named with a leading dot, the deployed file, the
// Variable Set files): a container that could write one could change what
// the next Deployment runs. This Deployment's own Source copy is not.
func (p *paths) panelOwned(path string) bool {
	if withinAny(path, p.sourceCopy) {
		return false
	}
	for _, dir := range p.composeDir {
		rel, err := filepath.Rel(dir, path)
		if err != nil || rel == ".." || strings.HasPrefix(rel, "../") {
			continue
		}
		first, _, _ := strings.Cut(rel, string(filepath.Separator))
		if first == "." || strings.HasPrefix(first, ".") || first == "docker-compose.yml" || first == "sets" {
			return true
		}
	}
	return false
}

// both is path cleaned, and also with its symlinks resolved when that
// differs.
func both(path string) []string {
	clean := filepath.Clean(path)
	if resolved := resolve(clean); resolved != clean {
		return []string{clean, resolved}
	}
	return []string{clean}
}

// resolve follows every symlink in path; see resolveStrict.
func resolve(path string) string {
	real, _ := resolveStrict(path)
	return real
}

// resolveStrict follows every symlink in path, component by component, as the
// kernel does: a .. after a link goes on from where the link leads. A
// component that does not exist counts as a directory, since it holds no link
// yet. ok is false when a link cannot be followed from the panel's side (its
// target is not there): dockerd on the host might follow it anywhere.
func resolveStrict(path string) (string, bool) {
	if !filepath.IsAbs(path) {
		return filepath.Clean(path), false
	}
	current := string(filepath.Separator)
	for _, part := range strings.Split(path, string(filepath.Separator)) {
		// current holds no link, so Join is also right about a "..".
		next := filepath.Join(current, part)
		info, err := os.Lstat(next)
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			return filepath.Clean(path), false
		}
		if err == nil && info.Mode()&fs.ModeSymlink != 0 {
			if next, err = filepath.EvalSymlinks(next); err != nil {
				return filepath.Clean(path), false
			}
		}
		current = next
	}
	return current, true
}

// places is where path leads for what opens it, which either cleans it as text
// first (dockerd a bind, Compose a Dockerfile) or gives it to the kernel as it
// is (Compose an env_file, buildx a secret), and with a .. after a link those
// are two places. The first is path cleaned, before any link. ok is as in
// resolveStrict.
func places(path string) ([]string, bool) {
	clean := filepath.Clean(path)
	cleaned, ok := resolveStrict(clean)
	if !ok {
		return nil, false
	}
	opened, ok := resolveStrict(path)
	return []string{clean, cleaned, opened}, ok
}

func within(path, dir string) bool {
	rel, err := filepath.Rel(dir, path)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, "../")
}

func withinAny(path string, dirs []string) bool {
	for _, dir := range dirs {
		if within(path, dir) {
			return true
		}
	}
	return false
}

func isAbs(path string) bool { return filepath.IsAbs(path) }

func join(dir, path string) string { return filepath.Join(dir, path) }

// endsInName reports whether the last part of path names something, rather
// than a slash or dots.
func endsInName(path string) bool {
	last := path[strings.LastIndex(path, "/")+1:]
	return last != "" && last != "." && last != ".."
}

// policyFiles lists the files that are there of those buildx would take for
// the build's policy: <dockerfile>.rego, and the one of dockerfile, which it
// uses when there is no Dockerfile.
func policyFiles(dockerfile string) []string {
	dockerfile = filepath.Clean(dockerfile)
	files := []string{dockerfile + ".rego"}
	if filepath.Base(dockerfile) == "Dockerfile" {
		files = append(files, filepath.Join(filepath.Dir(dockerfile), "dockerfile.rego"))
	}
	return slices.DeleteFunc(files, func(file string) bool {
		_, err := os.Lstat(file)
		return errors.Is(err, fs.ErrNotExist)
	})
}

// lostName reports whether path is not the name on the disk: Compose prints
// each byte that is not UTF-8 as U+FFFD, while it opens the name as it was.
func lostName(path string) bool { return strings.ContainsRune(path, utf8.RuneError) }

// renamed reports whether buildx would open another name than path: it writes
// every string in Unicode's composed form (NFC), so U+212A becomes a K.
func renamed(path string) bool { return !norm.NFC.IsNormalString(path) }

// file checks a host path a service reads or binds: inside the Compose
// directory or a root, as written and after symlinks, and not the Compose
// directory itself or the panel's own files in it. It reports whether the
// path passed.
func (c *checker) file(service, what, path string) bool {
	if path == "" {
		return true
	}
	if what == "bind" {
		before := len(c.violations)
		defer func() {
			for i := before; i < len(c.violations); i++ {
				c.violations[i].Bind = path
			}
		}()
	}
	if !isAbs(path) {
		c.add(service, "%s %s is not an absolute path", what, path)
		return false
	}
	if lostName(path) {
		c.add(service, "%s %s has a character in its name the panel cannot check", what, path)
		return false
	}
	candidates, ok := places(path)
	if !ok {
		c.add(service, "%s %s goes through a link the panel cannot follow", what, path)
		return false
	}
	for _, candidate := range candidates {
		if !withinAny(candidate, c.paths.roots) {
			c.add(service, "%s %s is outside the Compose directory and the allowed roots", what, path)
			return false
		}
		if what == "bind" && c.paths.panelOwned(candidate) {
			c.add(service, "%s %s is the panel's own files", what, path)
			return false
		}
		for _, dir := range c.paths.composeDir {
			if candidate == dir {
				c.add(service, "%s %s is the whole Compose directory", what, path)
				return false
			}
		}
		if withinAny(candidate, c.paths.private) {
			c.add(service, "%s %s is the panel's own files", what, path)
			return false
		}
	}
	return true
}

// inCompose checks a build path: inside the Compose directory only.
func (c *checker) inCompose(service, what, path string) {
	if !isAbs(path) {
		c.add(service, "%s %s is not an absolute path", what, path)
		return
	}
	if lostName(path) {
		c.add(service, "%s %s has a character in its name the panel cannot check", what, path)
		return
	}
	candidates, ok := places(path)
	if !ok {
		c.add(service, "%s %s goes through a link the panel cannot follow", what, path)
		return
	}
	// Compose hands buildx the real directory of a Dockerfile, so a link can
	// bring in what buildTemplates did not see.
	if slices.ContainsFunc(candidates, func(p string) bool { return hasTemplate(p) }) && !hasTemplate(path) {
		c.add(service, "%s %s is a link to a name with a ${ or %%{ in it, which buildx would replace", what, path)
		return
	}
	if slices.ContainsFunc(append(candidates, path), renamed) {
		c.add(service, "%s %s has a character in its name that buildx would replace", what, path)
		return
	}
	for _, candidate := range candidates {
		if !withinAny(candidate, c.paths.composeDir) {
			c.add(service, "%s %s is outside the Compose directory", what, path)
			return
		}
		if withinAny(candidate, c.paths.private) || c.paths.panelOwned(candidate) {
			c.add(service, "%s %s is the panel's own files", what, path)
			return
		}
	}
}

// nested refuses a bind inside another bind of the same Compose: a
// container that can write the outer one could swap the inner one for a
// symlink before the next up. The same path bound twice is not nested.
func (c *checker) nested() {
	for _, inner := range c.binds {
		for _, outer := range c.binds {
			a, b := resolve(filepath.Clean(inner.path)), resolve(filepath.Clean(outer.path))
			if a != b && within(a, b) {
				c.add(inner.service, "bind %s is inside bind %s", inner.path, outer.path)
				c.violations[len(c.violations)-1].Bind = inner.path
				break
			}
		}
	}
}
