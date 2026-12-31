// Package policy decides whether a resolved Compose config could take the
// host (.scratch/multi-user/spec.md, Compose policy; ADR-0032). Check reads
// the output of `docker compose config --format json --no-env-resolution`
// with every profile on, so interpolation, include and extends cannot hide a
// value. The rules are an allowlist: a service key the checker does not know
// is a violation.
package policy

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"maps"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"

	"relist-panel/internal/composeconfig"
)

// Violation is one reason a config needs approval. Message names the key and
// the path, never a value an environment or label carries.
type Violation struct {
	Service string `json:"service"`
	Message string `json:"message"`
	// Bind and Volume name the bind source or named volume key the
	// violation is about, for the Volume Explorer.
	Bind   string `json:"-"`
	Volume string `json:"-"`
}

// Rules is what a config is checked against.
type Rules struct {
	// ComposeDir holds the Compose file and its Source.
	ComposeDir string
	// Roots are the host paths outside ComposeDir a bind may use
	// (RELIST_POLICY_BIND_ROOTS).
	Roots []string
	// ProjectName is the Compose's `docker compose -p` name; a named volume
	// must be called <ProjectName>_<key>.
	ProjectName string
	// PanelDomain is the install's own domain, which no traefik label may name.
	PanelDomain string
	// Traefik is, per service, the Traefik labels the panel writes for the
	// Compose's own Domains (domains.Generated): the only Traefik labels a
	// service may carry with any effect.
	Traefik map[string]map[string]string
	// SourceCopy is this Deployment's private copy of its Source
	// (<ComposeDir>/.deployment-sources/<copy>), where its paths point;
	// empty when it has none.
	SourceCopy string
}

// harmless are service keys that cannot reach the host.
var harmless = []string{
	"annotations", "attach", "blkio_config", "cap_drop", "command", "container_name",
	"cpu_count", "cpu_percent", "cpu_period", "cpu_quota", "cpu_rt_period", "cpu_rt_runtime",
	"cpu_shares", "cpus", "cpuset", "depends_on", "develop", "dns", "dns_opt",
	"dns_search", "domainname", "entrypoint", "environment", "expose", "external_links",
	"extra_hosts", "group_add", "healthcheck", "hostname", "image", "init", "links", "logging",
	"mac_address", "mem_limit", "mem_reservation", "mem_swappiness", "memswap_limit",
	"oom_kill_disable", "oom_score_adj", "pids_limit", "platform", "ports", "profiles",
	"pull_policy", "read_only", "restart", "scale", "shm_size", "stdin_open", "stop_grace_period",
	"stop_signal", "storage_opt", "tmpfs", "tty", "ulimits", "user", "working_dir",
}

// topKeys are the config's own keys that are checked, or hold nothing by
// themselves.
var topKeys = []string{"name", "services", "networks", "volumes", "configs", "secrets"}

// checked are service keys allowed with the rules below.
var checked = []string{
	"build", "deploy", "networks", "volumes", "volumes_from", "env_file", "label_file", "secrets", "configs", "labels",
	"network_mode", "pid", "ipc", "uts", "cgroup", "userns_mode", "privileged", "use_api_socket",
	"post_start", "pre_stop",
}

// forbidden are service keys that are a violation whenever they carry a value.
var forbidden = []string{
	"cap_add", "devices", "device_cgroup_rules", "security_opt", "sysctls", "cgroup_parent",
	"runtime", "gpus", "provider",
}

type checker struct {
	rules      Rules
	services   map[string]map[string]any
	top        map[string]any
	paths      *paths
	violations []Violation
	binds      []bindUse
	followed   map[[2]string]bool // the files an include or extends led to
}

type bindUse struct {
	service string
	path    string
}

func (c *checker) add(service, format string, args ...any) {
	c.violations = append(c.violations, Violation{Service: service, Message: fmt.Sprintf(format, args...)})
}

// Check answers the config's violations. stored is the Compose's YAML as
// saved, read only for include and extends, which config merges away. The
// config is unescaped first, so a path with a $ is looked up under the name
// dockerd opens, and a violation names it that way.
func Check(config []byte, stored string, r Rules) ([]Violation, error) {
	var doc map[string]any
	if err := json.Unmarshal(composeconfig.Unescape(config), &doc); err != nil {
		return nil, fmt.Errorf("read resolved config: %w", err)
	}
	c := &checker{rules: r, top: doc, services: map[string]map[string]any{}, paths: newPaths(r), followed: map[[2]string]bool{}}
	for _, key := range slices.Sorted(maps.Keys(doc)) {
		// A job is a Container too, for one.
		if !slices.Contains(topKeys, key) && !strings.HasPrefix(key, "x-") && present(doc[key]) {
			c.add(orTop(""), "%s is not a key the policy knows", key)
		}
	}
	services, _ := doc["services"].(map[string]any)
	for name, raw := range services {
		service, _ := raw.(map[string]any)
		c.services[name] = service
	}
	if err := c.stored(stored); err != nil {
		return nil, err
	}
	names := make([]string, 0, len(c.services))
	for name := range c.services {
		names = append(names, name)
	}
	sort.Strings(names)
	for _, name := range names {
		c.service(name, c.services[name])
	}
	c.nested()
	return c.violations, nil
}

func (c *checker) service(name string, s map[string]any) {
	keys := make([]string, 0, len(s))
	for key := range s {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	for _, key := range keys {
		value := s[key]
		switch {
		case strings.HasPrefix(key, "x-"), slices.Contains(harmless, key):
		case slices.Contains(forbidden, key):
			if present(value) {
				c.add(name, "%s is not allowed", key)
			}
		case slices.Contains(checked, key):
			c.checkedKey(name, key, value)
		default:
			c.add(name, "%s is not a key the policy knows", key)
		}
	}
}

func (c *checker) checkedKey(name, key string, value any) {
	switch key {
	case "privileged", "use_api_socket":
		if value == true {
			c.add(name, "%s is not allowed", key)
		}
	case "network_mode":
		c.networkMode(name, value)
	case "pid", "ipc", "uts", "cgroup":
		c.namespace(name, key, value)
	case "userns_mode":
		if value == "host" {
			c.add(name, "userns_mode host is not allowed")
		}
	case "post_start", "pre_stop":
		for _, hook := range list(value) {
			if h, _ := hook.(map[string]any); h["privileged"] == true {
				c.add(name, "a privileged %s hook is not allowed", key)
			}
		}
	case "labels":
		c.labels(name, value)
	case "volumes":
		c.volumes(name, value)
	case "volumes_from":
		for _, entry := range list(value) {
			from, _ := entry.(string)
			if strings.HasPrefix(from, "container:") {
				c.add(name, "volumes_from another container is not allowed")
				continue
			}
			service, _, _ := strings.Cut(from, ":")
			if _, ok := c.services[service]; !ok {
				c.add(name, "volumes_from %s names nothing in this Compose", service)
			}
		}
	case "env_file":
		for _, entry := range list(value) {
			path := ""
			switch e := entry.(type) {
			case string:
				path = e
			case map[string]any:
				path, _ = e["path"].(string)
			}
			c.file(name, "env_file", path)
		}
	case "label_file":
		for _, entry := range list(value) {
			path, _ := entry.(string)
			c.file(name, "label_file", path)
		}
	case "secrets", "configs":
		c.references(name, key, value)
	case "build":
		c.build(name, value)
		c.builtImage(name, value)
	case "deploy":
		c.deploy(name, value)
	case "networks":
		c.networks(name, value)
	}
}

// namespace refuses sharing the host's pid, ipc, uts or cgroup namespace,
// or another container's outside this Compose.
func (c *checker) namespace(name, key string, value any) {
	mode, _ := value.(string)
	switch {
	case mode == "host":
		c.add(name, "%s host is not allowed", key)
	case strings.HasPrefix(mode, "container:"):
		c.add(name, "%s of another container is not allowed", key)
	case strings.HasPrefix(mode, "service:"):
		if _, ok := c.services[strings.TrimPrefix(mode, "service:")]; !ok {
			c.add(name, "%s names a service outside this Compose", key)
		}
	}
}

// networkMode allows no network, or the network of a service in this
// Compose. Any other mode names a network outside the checks networks makes:
// dockerd joins a network by its name, another Compose's included.
func (c *checker) networkMode(name string, value any) {
	mode, _ := value.(string)
	switch {
	case mode == "" || mode == "none":
	case strings.HasPrefix(mode, "service:"):
		if _, ok := c.services[strings.TrimPrefix(mode, "service:")]; !ok {
			c.add(name, "network_mode names a service outside this Compose")
		}
	case mode == "host":
		c.add(name, "network_mode host is not allowed")
	case strings.HasPrefix(mode, "container:"):
		c.add(name, "network_mode of another container is not allowed")
	default:
		c.add(name, "network_mode %s is not this Compose's own network", mode)
	}
}

func (c *checker) labels(name string, value any) {
	labels, _ := value.(map[string]any)
	c.dockerLabels(name, "service", labels)
	c.traefikLabels(name, "label", labels, c.rules.Traefik[name])
}

// traefikLabels allows only the Traefik labels the panel writes for the
// Compose's own Domains, with the very value it writes, plus turning Traefik
// off. Traefik merges routers, services, middlewares and transports of the
// same name across every container it reads, so any other label could take
// requests meant for the panel or another Project (ADR-0032).
func (c *checker) traefikLabels(name, what string, labels map[string]any, generated map[string]string) {
	keys := make([]string, 0, len(labels))
	for key := range labels {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	for _, key := range keys {
		lower := strings.ToLower(key)
		if !strings.HasPrefix(lower, "traefik.") {
			continue
		}
		text := fmt.Sprint(labels[key])
		if labels[key] == nil {
			text = ""
		}
		want, ok := generated[key]
		switch {
		case c.rules.PanelDomain != "" && namesHost(text, c.rules.PanelDomain):
			c.add(name, "%s %s names the panel's own domain", what, key)
		case ok && want == text:
		case lower == "traefik.enable" && isFalse(text):
		case lower == "traefik.docker.network" && text == sharedNetwork:
		default:
			c.add(name, "%s %s is not one the panel writes for this Compose's Domains; add the domain on the Domains tab instead", what, key)
		}
	}
}

// isFalse reports whether a traefik.enable value reads as false the way
// Traefik parses it.
func isFalse(value string) bool {
	b, err := strconv.ParseBool(strings.TrimSpace(value))
	return err == nil && !b
}

// builtImage keeps the names a built image is tagged with inside this
// Compose's own <project>- namespace: the image store is the host's, and
// no Deployment pulls, so a built postgres:16 would be what every other
// Compose that runs postgres:16 starts next.
func (c *checker) builtImage(name string, value any) {
	build, _ := value.(map[string]any)
	if build == nil {
		return
	}
	names := []any{c.services[name]["image"]}
	names = append(names, list(build["tags"])...)
	for _, raw := range names {
		ref, _ := raw.(string)
		if ref != "" && !strings.HasPrefix(strings.ToLower(ref), c.rules.ProjectName+"-") {
			c.add(name, "built image %s is not named %s-<name>", ref, c.rules.ProjectName)
		}
	}
}

// namesHost reports whether text holds host as a whole host name, not as
// the end of a longer one.
func namesHost(text, host string) bool {
	text, host = strings.ToLower(text), strings.ToLower(host)
	for start := 0; ; {
		i := strings.Index(text[start:], host)
		if i < 0 {
			return false
		}
		i += start
		end := i + len(host)
		if (i == 0 || !hostChar(text[i-1])) && (end == len(text) || !hostChar(text[end])) {
			return true
		}
		start = i + 1
	}
}

func hostChar(b byte) bool {
	return b == '.' || b == '-' || b >= 'a' && b <= 'z' || b >= '0' && b <= '9'
}

func (c *checker) volumes(name string, value any) {
	for _, entry := range list(value) {
		mount, _ := entry.(map[string]any)
		kind, _ := mount["type"].(string)
		source, _ := mount["source"].(string)
		switch kind {
		case "bind":
			if c.file(name, "bind", source) {
				c.binds = append(c.binds, bindUse{service: name, path: source})
			}
		case "volume":
			if source != "" {
				c.namedVolume(name, source)
			}
		case "tmpfs":
		default:
			c.add(name, "a %s mount is not allowed", kind)
		}
	}
}

// namedVolume refuses a volume that can open a host path or another
// Compose's data.
func (c *checker) namedVolume(name, key string) {
	before := len(c.violations)
	defer func() {
		for i := before; i < len(c.violations); i++ {
			c.violations[i].Volume = key
		}
	}()
	volumes, _ := c.top["volumes"].(map[string]any)
	volume, ok := volumes[key].(map[string]any)
	if !ok {
		c.add(name, "volume %s is not declared", key)
		return
	}
	if driver, _ := volume["driver"].(string); driver != "" && driver != "local" {
		c.add(name, "volume %s uses driver %s", key, driver)
	}
	if present(volume["driver_opts"]) {
		c.add(name, "volume %s sets driver_opts", key)
	}
	if volume["external"] == true {
		c.add(name, "volume %s is external", key)
	}
	labels, _ := volume["labels"].(map[string]any)
	c.dockerLabels(name, "volume "+key, labels)
	if want := c.rules.ProjectName + "_" + key; volume["name"] != want {
		c.add(name, "volume %s is not named %s", key, want)
	}
}

// references checks the top-level secrets or configs a service uses.
func (c *checker) references(name, key string, value any) {
	top, _ := c.top[key].(map[string]any)
	for _, entry := range list(value) {
		ref := referenced(entry)
		def, _ := top[ref].(map[string]any)
		if def == nil {
			continue
		}
		if present(def["environment"]) {
			c.add(name, "%s %s is read from the panel's environment", strings.TrimSuffix(key, "s"), ref)
		}
		if file, ok := def["file"].(string); ok {
			c.file(name, strings.TrimSuffix(key, "s")+" "+ref, file)
		}
		if !present(def["file"]) && !present(def["content"]) && !present(def["environment"]) && !present(def["external"]) {
			c.add(name, "%s %s is empty, and Compose would mount the panel's own working directory in its place", strings.TrimSuffix(key, "s"), ref)
		}
	}
}

// referenced is the name of the top-level secret or config an entry of a
// service uses.
func referenced(entry any) string {
	switch e := entry.(type) {
	case string:
		return e
	case map[string]any:
		ref, _ := e["source"].(string)
		return ref
	}
	return ""
}

// buildKeys are the build keys the policy knows; the ones that can reach
// the host are checked below.
var buildKeys = []string{
	"context", "dockerfile", "dockerfile_inline", "args", "labels", "target", "tags", "platforms",
	"pull", "no_cache", "shm_size", "extra_hosts", "cache_from", "cache_to", "additional_contexts",
	"network", "privileged", "entitlements", "secrets", "ssh", "ulimits", "provenance", "sbom",
}

func (c *checker) build(name string, value any) {
	build, _ := value.(map[string]any)
	if build == nil {
		return
	}
	for key := range build {
		if !slices.Contains(buildKeys, key) && !strings.HasPrefix(key, "x-") {
			c.add(name, "build %s is not a key the policy knows", key)
		}
	}
	c.buildTemplates(name, build)
	for _, key := range []string{"cache_from", "cache_to"} {
		for _, entry := range list(build[key]) {
			text, _ := entry.(string)
			c.buildCache(name, key, text)
		}
	}
	context, _ := build["context"].(string)
	if context == "" {
		// Compose fills one in when the YAML has none, so this one is written
		// and came out empty.
		c.add(name, "build context is empty, which buildx takes for the panel's own working directory")
	}
	local := context != "" && !fetched(context)
	if local {
		c.contextPath(name, "build context", context)
	}
	dockerfile, _ := build["dockerfile"].(string)
	switch {
	case local && (dockerfile != "" || !present(build["dockerfile_inline"])):
		c.dockerfile(name, context, dockerfile)
	case fetched(context) && dockerfile != "":
		c.fetchedDockerfile(name, dockerfile)
	}
	additional, _ := build["additional_contexts"].(map[string]any)
	for key, raw := range additional {
		path, _ := raw.(string)
		switch {
		case strings.HasPrefix(path, "oci-layout://"):
			// buildx takes the last @ and the last : for a digest and a tag,
			// so only a path without either is sure to be the one it opens.
			layout := imageLayout.FindStringSubmatch(path)
			if layout == nil {
				c.add(name, "additional context %s %s is not an image layout the policy can read", key, path)
				continue
			}
			c.inCompose(name, "additional context "+key, layout[1])
		case strings.HasPrefix(path, "service:"), strings.HasPrefix(path, "target:"), strings.HasPrefix(path, "docker-image://"), fetched(path):
		default:
			c.contextPath(name, "additional context "+key, path)
		}
	}
	if build["network"] == "host" {
		c.add(name, "build network host is not allowed")
	}
	if build["privileged"] == true {
		c.add(name, "a privileged build is not allowed")
	}
	if present(build["entitlements"]) {
		c.add(name, "build entitlements are not allowed")
	}
	if present(build["ssh"]) {
		c.add(name, "build ssh is not allowed")
	}
	// Build labels end up on the image, and from it on the container.
	buildLabels, _ := build["labels"].(map[string]any)
	c.dockerLabels(name, "build", buildLabels)
	c.traefikLabels(name, "build label", buildLabels, nil)
	if secrets, ok := build["secrets"]; ok {
		c.references(name, "secrets", secrets)
		c.buildSecrets(name, secrets)
	}
}

// dockerfile checks the Dockerfile of a build whose context is a path, and the
// policy file buildx looks for beside it. That one is no part of the build:
// buildx reads it in the panel's own Container, through a link too, and tells
// the lines it cannot parse in the build log.
func (c *checker) dockerfile(name, context, path string) {
	named := path != ""
	if !named {
		path = "Dockerfile"
	}
	if !isAbs(path) {
		path = join(context, path)
	} else if !endsInName(path) {
		// Compose joins the last name to the directory once more, so <dir>/a/
		// would be <dir>/a/a.
		c.add(name, "dockerfile %s does not end in the name of a file", path)
		return
	}
	if named {
		c.inCompose(name, "dockerfile", path)
	}
	for _, file := range policyFiles(path) {
		c.inCompose(name, "build policy", file)
	}
}

// imageLayout is the address of an image layout: its directory, a tag and a
// digest.
var imageLayout = regexp.MustCompile(`^oci-layout://([^:@]*)(?::\w[\w.-]*)?(?:@sha256:[0-9a-f]{64})?$`)

// fetchedDockerfile checks the Dockerfile of a build whose context buildx
// fetches. A relative one is in what it fetches; an absolute one, and the
// policy beside it, buildx opens on the panel's side.
func (c *checker) fetchedDockerfile(name, path string) {
	switch {
	case isAbs(path):
		c.dockerfile(name, "", path)
	case slices.Contains(strings.Split(path, "/"), ".."):
		c.add(name, "dockerfile %s leads out of the fetched build context", path)
	case strings.Contains(path, "://") && !strings.HasPrefix(path, "https://") && !strings.HasPrefix(path, "http://"):
		c.add(name, "dockerfile %s is neither a path nor an address the policy knows", path)
	}
}

// buildCache checks one entry of cache_from or cache_to: the name of an image,
// or key=value pairs, their keys in any case. A local cache reads or writes a
// path on the panel's side; the other types reach a registry or a store.
// The entry is not shown, since it can hold a store's token.
func (c *checker) buildCache(name, key, entry string) {
	if hasTemplate(entry) {
		return // refused already
	}
	if strings.ContainsAny(entry, "\"\r\n") {
		// buildx reads the pairs as CSV, where a quote can hide a key.
		c.add(name, "build %s has a quote or a line break in it, which the policy cannot read", key)
		return
	}
	if !strings.ContainsAny(entry, ",=") {
		return
	}
	known := false
	for _, pair := range strings.Split(entry, ",") {
		field, value, _ := strings.Cut(pair, "=")
		if !strings.EqualFold(strings.TrimSpace(field), "type") {
			continue
		}
		if value == "local" {
			c.add(name, "build %s of type local is not allowed", key)
			return
		}
		if known = slices.Contains([]string{"registry", "inline", "gha", "s3", "azblob"}, value); !known {
			break
		}
	}
	if !known {
		c.add(name, "build %s is of a type the policy does not know", key)
	}
}

// buildSecrets refuses a secret that names another file than the one checked.
// Compose hands it to buildx as the text id=<target>,type=file,src=<file>,
// which buildx reads as CSV: a comma or a quote in there can add a src, and
// the last one counts. As in buildTemplates, a ${ in there is an expression.
func (c *checker) buildSecrets(name string, secrets any) {
	top, _ := c.top["secrets"].(map[string]any)
	for _, entry := range list(secrets) {
		ref := referenced(entry)
		def, _ := top[ref].(map[string]any)
		file, _ := def["file"].(string)
		use, _ := entry.(map[string]any)
		target, _ := use["target"].(string)
		switch {
		case hasTemplate(file):
			c.add(name, "build secret %s has a ${ or %%{ in it, which buildx would replace", ref)
		case renamed(file):
			c.add(name, "build secret %s has a character in its name that buildx would replace", ref)
		case strings.ContainsAny(file+target, ",\"\r\n"):
			c.add(name, "build secret %s has a comma, a quote or a line break in its file or target", ref)
		}
	}
}

// buildTemplates refuses what buildx would work out by itself. It reads what
// Compose hands it as HCL, where ${...} and %{...} are expressions, so a path
// with one is not the path checked here. In args and dockerfile_inline Compose
// escapes the ${, and nothing in them is checked.
func (c *checker) buildTemplates(name string, build map[string]any) {
	parts := map[string]any{"image": c.services[name]["image"]}
	for key, value := range build {
		if key != "args" && key != "dockerfile_inline" {
			parts["build "+key] = value
		}
	}
	for part, value := range parts {
		if hasTemplate(value) {
			c.add(name, "%s has a ${ or %%{ in it, which buildx would replace", part)
		}
	}
}

// hasTemplate reports whether a string anywhere in value, a map's keys
// included, holds an HCL expression.
func hasTemplate(value any) bool {
	switch v := value.(type) {
	case string:
		return strings.Contains(v, "${") || strings.Contains(v, "%{")
	case []any:
		return slices.ContainsFunc(v, hasTemplate)
	case map[string]any:
		for key, item := range v {
			if hasTemplate(key) || hasTemplate(item) {
				return true
			}
		}
	}
	return false
}

// fetched reports whether buildx fetches a context from an address. It does
// so for these spellings only. One it cannot read as an address after all it
// takes for a path in the panel's working directory, where nothing has such a
// name, so only a .. could lead anywhere from there.
func fetched(context string) bool {
	if slices.Contains(strings.Split(context, "/"), "..") {
		return false
	}
	return slices.ContainsFunc([]string{"https://", "http://", "git://", "ssh://", "git@", "github.com/"}, func(prefix string) bool {
		return strings.HasPrefix(context, prefix)
	})
}

// contextPath checks a build context that buildx opens as a directory. One
// with :// in it Compose and buildx each read in their own way (cwd:///etc is
// /etc, and next to /a://b a Dockerfile's path stays as written).
func (c *checker) contextPath(name, what, path string) {
	if strings.Contains(path, "://") {
		c.add(name, "%s %s is neither a path nor an address the policy knows", what, path)
		return
	}
	c.inCompose(name, what, path)
}

// present reports whether a value is set to something.
func present(value any) bool {
	switch v := value.(type) {
	case nil:
		return false
	case string:
		return v != ""
	case bool:
		return v
	case []any:
		return len(v) > 0
	case map[string]any:
		return len(v) > 0
	}
	return true
}

func list(value any) []any {
	l, _ := value.([]any)
	return l
}

// Hash is the SHA-256 of the config with its keys in a fixed order: what an
// approval is for.
func Hash(config []byte) (string, error) {
	var doc any
	if err := json.Unmarshal(config, &doc); err != nil {
		return "", fmt.Errorf("read resolved config: %w", err)
	}
	canonical, err := json.Marshal(doc) // map keys marshal sorted
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(canonical)
	return hex.EncodeToString(sum[:]), nil
}

// deployKeys are the deploy keys the policy knows; resources may not
// reserve devices (another spelling of gpus and devices).
var deployKeys = []string{"mode", "replicas", "labels", "update_config", "rollback_config", "restart_policy", "placement", "resources", "endpoint_mode"}

func (c *checker) deploy(name string, value any) {
	deploy, _ := value.(map[string]any)
	for key := range deploy {
		if !slices.Contains(deployKeys, key) && !strings.HasPrefix(key, "x-") {
			c.add(name, "deploy %s is not a key the policy knows", key)
		}
	}
	resources, _ := deploy["resources"].(map[string]any)
	for _, kind := range []string{"limits", "reservations"} {
		limits, _ := resources[kind].(map[string]any)
		for key, v := range limits {
			if !slices.Contains([]string{"cpus", "memory", "pids"}, key) && present(v) {
				c.add(name, "deploy resources %s %s is not allowed", kind, key)
			}
		}
	}
}

// sharedNetwork is the panel's own network (ADR-0014), external by design.
const sharedNetwork = "relist-network"

// networks checks the top-level networks a service joins: this Compose's
// own bridges, or the panel's shared network.
func (c *checker) networks(name string, value any) {
	joined, _ := value.(map[string]any)
	top, _ := c.top["networks"].(map[string]any)
	for key := range joined {
		def, _ := top[key].(map[string]any)
		if def == nil {
			continue
		}
		if key == sharedNetwork && def["name"] == sharedNetwork && def["external"] == true {
			c.reservedAlias(name, joined[key])
			continue
		}
		if def["external"] == true {
			c.add(name, "network %s is external", key)
		}
		if driver, _ := def["driver"].(string); driver != "" && driver != "bridge" {
			c.add(name, "network %s uses driver %s", key, driver)
		}
		if present(def["driver_opts"]) {
			c.add(name, "network %s sets driver_opts", key)
		}
		labels, _ := def["labels"].(map[string]any)
		c.dockerLabels(name, "network "+key, labels)
		if want := c.rules.ProjectName + "_" + key; def["name"] != want {
			c.add(name, "network %s is not named %s", key, want)
		}
	}
}

// registryHost is the panel's Registry container on the shared network. The
// panel and its cleanup send the Registry's system login to it by this name,
// so a service answering to it there would get that login from Docker's DNS.
const registryHost = "relist-registry"

// databaseHost matches the stable name of a panel Database (ADR-0039).
var databaseHost = regexp.MustCompile(`^relist-db-[0-9]+$`)

// databaseAliasSuffix ends every readable Database name on the shared network.
const databaseAliasSuffix = ".db.internal"

// reservedAlias refuses a service on the shared network that Docker's DNS
// would answer for a name the panel owns: relist-registry, a Database's
// relist-db-<n> or any *.db.internal. The names checked are its service name,
// its container_name and its aliases there. DNS names match in any case and
// with a final dot.
func (c *checker) reservedAlias(name string, attachment any) {
	names := []string{name}
	if container, ok := c.services[name]["container_name"].(string); ok {
		names = append(names, container)
	}
	settings, _ := attachment.(map[string]any)
	for _, alias := range list(settings["aliases"]) {
		if text, ok := alias.(string); ok {
			names = append(names, text)
		}
	}
	for _, n := range names {
		n = strings.ToLower(strings.TrimSuffix(n, "."))
		if n == registryHost {
			c.add(name, "%s on %s is the panel's Registry", registryHost, sharedNetwork)
			return
		}
		if databaseHost.MatchString(n) || strings.HasSuffix(n, databaseAliasSuffix) {
			c.add(name, "%s on %s is reserved for the panel's Databases", n, sharedNetwork)
			return
		}
	}
}

// dockerLabels refuses com.docker.* labels: Compose sets them, and the
// panel finds a Compose's containers, volumes and networks by them, so a
// forged one would pass as another Compose's.
func (c *checker) dockerLabels(name, what string, labels map[string]any) {
	keys := make([]string, 0, len(labels))
	for key := range labels {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	for _, key := range keys {
		if strings.HasPrefix(key, "com.docker.") {
			c.add(name, "%s label %s is Docker's own", what, key)
		}
	}
}
