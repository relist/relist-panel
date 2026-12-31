package policy

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// fixture is a Compose directory and the rules over it.
type fixture struct {
	dir   string
	rules Rules
}

func newFixture(t *testing.T) fixture {
	t.Helper()
	root := t.TempDir()
	dir := filepath.Join(root, ".composes", "1")
	for _, d := range []string{"data", "src", ".ssh", "sets"} {
		if err := os.MkdirAll(filepath.Join(dir, d), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	srv := filepath.Join(root, "srv")
	if err := os.MkdirAll(srv, 0o755); err != nil {
		t.Fatal(err)
	}
	return fixture{dir: dir, rules: Rules{ComposeDir: dir, Roots: []string{srv}, ProjectName: "relist-c1", PanelDomain: "panel.example.com",
		Traefik: map[string]map[string]string{"web": {
			"traefik.enable":                                        "true",
			"traefik.http.routers.c1-web.rule":                      "Host(`app.example.com`)",
			"traefik.http.services.c1-web.loadbalancer.server.port": "80",
		}}}}
}

// config is a resolved config with one service "web" (plus any extra
// top-level keys).
func config(t *testing.T, web map[string]any, top map[string]any) []byte {
	t.Helper()
	doc := map[string]any{"name": "relist-c1", "services": map[string]any{"web": web}}
	for k, v := range top {
		doc[k] = v
	}
	raw, err := json.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func bind(source string) map[string]any {
	return map[string]any{"type": "bind", "source": source, "target": "/mnt", "bind": map[string]any{}}
}

// ordinary is a Compose as the panel deploys it: named volume, a bind
// under the Compose directory, Domain labels, the shared network, the log
// cap, a Variable Set file, a healthcheck and resources.
func ordinary(f fixture) map[string]any {
	return map[string]any{
		"image":       "nginx:1.27",
		"command":     nil,
		"entrypoint":  nil,
		"environment": map[string]any{"A": "1"},
		"env_file":    []any{map[string]any{"path": filepath.Join(f.dir, "sets", "3.env")}},
		"labels": map[string]any{
			"traefik.enable":                                        "true",
			"traefik.http.routers.c1-web.rule":                      "Host(`app.example.com`)",
			"traefik.http.services.c1-web.loadbalancer.server.port": "80",
		},
		"logging":     map[string]any{"driver": "json-file", "options": map[string]any{"max-size": "10m", "max-file": "5"}},
		"networks":    map[string]any{"default": nil, "relist-network": map[string]any{"aliases": []any{"web.c1.internal"}}},
		"healthcheck": map[string]any{"test": []any{"CMD", "true"}},
		"deploy":      map[string]any{"resources": map[string]any{"limits": map[string]any{"memory": "512M"}}},
		"restart":     "unless-stopped",
		"ports":       []any{map[string]any{"target": 80, "published": "8080", "protocol": "tcp", "mode": "ingress"}},
		"depends_on":  map[string]any{},
		"volumes": []any{
			map[string]any{"type": "volume", "source": "db", "target": "/var/lib/db", "volume": map[string]any{}},
			bind(filepath.Join(f.dir, "data")),
			bind(filepath.Join(f.dir, "src", "conf")),
			map[string]any{"type": "tmpfs", "target": "/tmp"},
		},
	}
}

func ordinaryTop() map[string]any {
	return map[string]any{
		"volumes":  map[string]any{"db": map[string]any{"name": "relist-c1_db"}},
		"networks": map[string]any{"default": map[string]any{"name": "relist-c1_default"}, "relist-network": map[string]any{"name": "relist-network", "external": true}},
	}
}

func TestOrdinaryComposePasses(t *testing.T) {
	f := newFixture(t)
	violations, err := Check(config(t, ordinary(f), ordinaryTop()), "services: {web: {image: nginx}}", f.rules)
	if err != nil || len(violations) != 0 {
		t.Fatalf("violations = %+v, err = %v", violations, err)
	}
}

func TestEachViolation(t *testing.T) {
	f := newFixture(t)
	outside := t.TempDir()
	escape := filepath.Join(f.dir, "src", "escape")
	if err := os.Symlink(outside, escape); err != nil {
		t.Fatal(err)
	}
	cases := []struct {
		name string
		web  map[string]any
		top  map[string]any
	}{
		{"bind outside", map[string]any{"volumes": []any{bind("/etc")}}, nil},
		{"docker socket", map[string]any{"volumes": []any{bind("/var/run/docker.sock")}}, nil},
		{"symlink escaping the source", map[string]any{"volumes": []any{bind(filepath.Join(escape, "x"))}}, nil},
		{"compose directory itself", map[string]any{"volumes": []any{bind(f.dir)}}, nil},
		{"ssh keys", map[string]any{"volumes": []any{bind(filepath.Join(f.dir, ".ssh"))}}, nil},
		{"nested binds", map[string]any{"volumes": []any{bind(filepath.Join(f.dir, "data")), map[string]any{"type": "bind", "source": filepath.Join(f.dir, "data", "inner"), "target": "/i"}}}, nil},
		{"env_file outside", map[string]any{"env_file": []any{map[string]any{"path": "/etc/environment"}}}, nil},
		{"label_file outside", map[string]any{"label_file": []any{"/etc/hostname"}}, nil},
		{"config file outside", map[string]any{"configs": []any{map[string]any{"source": "c"}}}, map[string]any{"configs": map[string]any{"c": map[string]any{"name": "relist-c1_c", "file": "/etc/passwd"}}}},
		{"secret file outside", map[string]any{"secrets": []any{map[string]any{"source": "s"}}}, map[string]any{"secrets": map[string]any{"s": map[string]any{"name": "relist-c1_s", "file": "/etc/shadow"}}}},
		{"secret from environment", map[string]any{"secrets": []any{map[string]any{"source": "s"}}}, map[string]any{"secrets": map[string]any{"s": map[string]any{"name": "relist-c1_s", "environment": "HOME"}}}},
		{"config from environment", map[string]any{"configs": []any{map[string]any{"source": "c"}}}, map[string]any{"configs": map[string]any{"c": map[string]any{"name": "relist-c1_c", "environment": "HOME"}}}},
		{"volume driver_opts", map[string]any{"volumes": []any{map[string]any{"type": "volume", "source": "v", "target": "/v"}}}, map[string]any{"volumes": map[string]any{"v": map[string]any{"name": "relist-c1_v", "driver_opts": map[string]any{"device": "/", "o": "bind", "type": "none"}}}}},
		{"volume driver", map[string]any{"volumes": []any{map[string]any{"type": "volume", "source": "v", "target": "/v"}}}, map[string]any{"volumes": map[string]any{"v": map[string]any{"name": "relist-c1_v", "driver": "nfs"}}}},
		{"volume external", map[string]any{"volumes": []any{map[string]any{"type": "volume", "source": "v", "target": "/v"}}}, map[string]any{"volumes": map[string]any{"v": map[string]any{"name": "other_db", "external": true}}}},
		{"volume foreign name", map[string]any{"volumes": []any{map[string]any{"type": "volume", "source": "v", "target": "/v"}}}, map[string]any{"volumes": map[string]any{"v": map[string]any{"name": "relist-c2_db"}}}},
		{"volumes_from container", map[string]any{"volumes_from": []any{"container:db"}}, nil},
		{"privileged", map[string]any{"privileged": true}, nil},
		{"cap_add", map[string]any{"cap_add": []any{"SYS_ADMIN"}}, nil},
		{"devices", map[string]any{"devices": []any{map[string]any{"source": "/dev/sda", "target": "/dev/sda"}}}, nil},
		{"device_cgroup_rules", map[string]any{"device_cgroup_rules": []any{"a *:* rwm"}}, nil},
		{"security_opt", map[string]any{"security_opt": []any{"seccomp=unconfined"}}, nil},
		{"sysctls", map[string]any{"sysctls": map[string]any{"kernel.x": "1"}}, nil},
		{"cgroup_parent", map[string]any{"cgroup_parent": "/"}, nil},
		{"runtime", map[string]any{"runtime": "runc"}, nil},
		{"use_api_socket", map[string]any{"use_api_socket": true}, nil},
		{"gpus", map[string]any{"gpus": []any{map[string]any{"count": -1}}}, nil},
		{"provider", map[string]any{"provider": map[string]any{"type": "model"}}, nil},
		{"userns_mode host", map[string]any{"userns_mode": "host"}, nil},
		{"pid host", map[string]any{"pid": "host"}, nil},
		{"ipc host", map[string]any{"ipc": "host"}, nil},
		{"uts host", map[string]any{"uts": "host"}, nil},
		{"cgroup host", map[string]any{"cgroup": "host"}, nil},
		{"network_mode host", map[string]any{"network_mode": "host"}, nil},
		{"network_mode container", map[string]any{"network_mode": "container:other"}, nil},
		{"pid of a service elsewhere", map[string]any{"pid": "service:nope"}, nil},
		{"hook privileged", map[string]any{"post_start": []any{map[string]any{"command": []any{"id"}, "privileged": true}}}, nil},
		{"image mount", map[string]any{"volumes": []any{map[string]any{"type": "image", "source": "alpine", "target": "/i"}}}, nil},
		{"npipe mount", map[string]any{"volumes": []any{map[string]any{"type": "npipe", "source": "x", "target": "/p"}}}, nil},
		{"build context outside", map[string]any{"build": map[string]any{"context": "/etc", "dockerfile": "Dockerfile"}}, nil},
		{"build context in a bind root", map[string]any{"build": map[string]any{"context": f.rules.Roots[0], "dockerfile": "Dockerfile"}}, nil},
		{"dockerfile outside", map[string]any{"build": map[string]any{"context": filepath.Join(f.dir, "src"), "dockerfile": "/etc/Dockerfile"}}, nil},
		{"additional context outside", map[string]any{"build": map[string]any{"context": filepath.Join(f.dir, "src"), "additional_contexts": map[string]any{"x": "/etc"}}}, nil},
		{"build network host", map[string]any{"build": map[string]any{"context": filepath.Join(f.dir, "src"), "network": "host"}}, nil},
		{"build privileged", map[string]any{"build": map[string]any{"context": filepath.Join(f.dir, "src"), "privileged": true}}, nil},
		{"build entitlements", map[string]any{"build": map[string]any{"context": filepath.Join(f.dir, "src"), "entitlements": []any{"network.host"}}}, nil},
		{"build ssh", map[string]any{"build": map[string]any{"context": filepath.Join(f.dir, "src"), "ssh": []any{"default"}}}, nil},
		{"unknown key", map[string]any{"made_up_key": true}, nil},
		{"traefik label naming the panel", map[string]any{"labels": map[string]any{"traefik.http.routers.x.rule": "Host(`panel.example.com`)"}}, nil},
		{"router for every path", map[string]any{"labels": map[string]any{"traefik.http.routers.x.rule": "PathPrefix(`/`)"}}, nil},
		{"router by regexp", map[string]any{"labels": map[string]any{"traefik.http.routers.x.rule": "HostRegexp(`.+`)"}}, nil},
		{"router for a host no Domain of this Compose has", map[string]any{"labels": map[string]any{"traefik.http.routers.x.rule": "Host(`victim.example.com`)"}}, nil},
		{"router widening a Domain", map[string]any{"labels": map[string]any{"traefik.http.routers.x.rule": "Host(`shop.example.com`)"}}, nil},
		{"panel router with another rule", map[string]any{"labels": map[string]any{"traefik.http.routers.c1-web.rule": "HostRegexp(`.+`)"}}, nil},
		{"service merged into the panel's", map[string]any{"labels": map[string]any{"traefik.enable": "true", "traefik.http.services.panel.loadbalancer.server.port": "80"}}, nil},
		{"middleware", map[string]any{"labels": map[string]any{"traefik.http.middlewares.x.headers.customrequestheaders.a": "b"}}, nil},
		{"tls options", map[string]any{"labels": map[string]any{"traefik.http.routers.c1-web.tls.options": "weak@file"}}, nil},
		{"shared network label elsewhere", map[string]any{"labels": map[string]any{"traefik.docker.network": "relist-c2_default"}}, nil},
		{"build traefik label", map[string]any{"build": map[string]any{"context": filepath.Join(f.dir, "src"), "labels": map[string]any{"traefik.enable": "true"}}}, nil},
		{"build docker label", map[string]any{"build": map[string]any{"context": filepath.Join(f.dir, "src"), "labels": map[string]any{"com.docker.compose.project": "relist-c2"}}}, nil},
		{"router key in another case", map[string]any{"labels": map[string]any{"Traefik.HTTP.Routers.x.Rule": "PathPrefix(`/`)"}}, nil},
		{"router priority", map[string]any{"labels": map[string]any{"traefik.http.routers.c1-web.priority": "999999999"}}, nil},
		{"tcp router", map[string]any{"labels": map[string]any{"traefik.tcp.routers.x.rule": "HostSNI(`*`)"}}, nil},
		{"udp router", map[string]any{"labels": map[string]any{"traefik.udp.routers.x.entrypoints": "websecure"}}, nil},
		{"network_mode another compose's network", map[string]any{"network_mode": "relist-c2_default"}, nil},
		{"network_mode bridge", map[string]any{"network_mode": "bridge"}, nil},
		{"built image named like another's", map[string]any{"image": "postgres:16", "build": map[string]any{"context": filepath.Join(f.dir, "src")}}, nil},
		{"built image in a registry", map[string]any{"image": "ghcr.io/example/app:1", "build": map[string]any{"context": filepath.Join(f.dir, "src")}}, nil},
		{"built image of a longer project name", map[string]any{"image": "relist-c12-web", "build": map[string]any{"context": filepath.Join(f.dir, "src")}}, nil},
		{"build tag named like another's", map[string]any{"image": "relist-c1-web", "build": map[string]any{"context": filepath.Join(f.dir, "src"), "tags": []any{"postgres:16"}}}, nil},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			web := mergeImage(c.web)
			violations, err := Check(config(t, web, c.top), "", f.rules)
			if err != nil {
				t.Fatal(err)
			}
			if len(violations) == 0 {
				t.Fatal("no violation")
			}
			for _, v := range violations {
				if v.Service == "" || v.Message == "" {
					t.Errorf("violation %+v names no service or message", v)
				}
			}
		})
	}
}

func TestAllowedShapes(t *testing.T) {
	f := newFixture(t)
	for name, web := range map[string]map[string]any{
		"bind in a root":                    {"volumes": []any{bind(filepath.Join(f.rules.Roots[0], "media"))}},
		"same bind twice":                   {"volumes": []any{bind(filepath.Join(f.dir, "data")), map[string]any{"type": "bind", "source": filepath.Join(f.dir, "data"), "target": "/again"}}},
		"privileged false":                  {"privileged": false},
		"network of another service":        {"network_mode": "service:db"},
		"volumes_from a service":            {"volumes_from": []any{"db:ro"}},
		"build in the source":               {"build": map[string]any{"context": filepath.Join(f.dir, "src"), "dockerfile": "Dockerfile", "additional_contexts": map[string]any{"base": "docker-image://alpine", "dep": "service:db"}}},
		"build from git":                    {"build": map[string]any{"context": "https://github.com/example/app.git#main", "dockerfile": "Dockerfile"}},
		"traefik off":                       {"labels": map[string]any{"traefik.enable": "false"}},
		"traefik off on the shared network": {"labels": map[string]any{"Traefik.Enable": "0", "traefik.docker.network": "relist-network"}},
		"the panel's own Domain labels":     {"labels": map[string]any{"traefik.enable": "true", "traefik.http.routers.c1-web.rule": "Host(`app.example.com`)"}},
		"a build label":                     {"build": map[string]any{"context": filepath.Join(f.dir, "src"), "labels": map[string]any{"org.opencontainers.image.title": "app"}}},
		"network_mode none":                 {"network_mode": "none"},
		"built image in its namespace":      {"image": "relist-c1-web:latest", "build": map[string]any{"context": filepath.Join(f.dir, "src"), "tags": []any{"relist-c1-web:v2"}}},
		"bind to a missing file":            {"volumes": []any{bind(filepath.Join(f.dir, "src", "not-yet", "file"))}},
	} {
		t.Run(name, func(t *testing.T) {
			doc := map[string]any{"name": "relist-c1", "services": map[string]any{"web": mergeImage(web), "db": map[string]any{"image": "postgres"}}}
			raw, _ := json.Marshal(doc)
			violations, err := Check(raw, "", f.rules)
			if err != nil || len(violations) != 0 {
				t.Fatalf("violations = %+v, err = %v", violations, err)
			}
		})
	}
}

// mergeImage gives a service that builds nothing an image, as config does;
// a built service without image gets none.
func mergeImage(web map[string]any) map[string]any {
	out := map[string]any{}
	if _, builds := web["build"]; !builds {
		out["image"] = "nginx"
	}
	for k, v := range web {
		out[k] = v
	}
	return out
}

func TestStoredIncludeAndExtends(t *testing.T) {
	f := newFixture(t)
	for _, name := range []string{"other.yml", "sub/a.yml", "base.yml"} {
		f.put(t, name, plainYAML)
	}
	raw := config(t, map[string]any{"image": "nginx"}, nil)
	for stored, wantViolation := range map[string]bool{
		"include: [other.yml]\nservices: {web: {image: nginx}}":                            false,
		"include: [{path: [sub/a.yml]}]\nservices: {web: {image: nginx}}":                  false,
		"services: {web: {extends: {file: base.yml, service: web}}}":                       false,
		"services: {web: {extends: web2}, web2: {image: nginx}}":                           false,
		"include: [/etc/compose.yml]\nservices: {web: {image: nginx}}":                     true,
		"include: [../other/compose.yml]\nservices: {web: {image: nginx}}":                 true,
		"include: ['${DIR}/compose.yml']\nservices: {web: {image: nginx}}":                 true,
		"include: ['oci://registry.example.com/app:1']\nservices: {web: {image: nginx}}":   true,
		"include: [{path: /etc/x.yml}]\nservices: {web: {image: nginx}}":                   true,
		"services: {web: {extends: {file: /srv/base.yml, service: web}}}":                  true,
		"services: {web: {extends: {file: 'https://example.com/base.yml', service: web}}}": true,
	} {
		violations, err := Check(raw, stored, f.rules)
		if err != nil {
			t.Fatalf("%q: %v", stored, err)
		}
		if got := len(violations) > 0; got != wantViolation {
			t.Errorf("%q: violations = %+v, want violation %v", stored, violations, wantViolation)
		}
	}
}

// A violation names the service, the key and the path, never a value an
// environment or label carries.
func TestViolationsCarryNoValues(t *testing.T) {
	f := newFixture(t)
	web := map[string]any{
		"image":       "nginx",
		"environment": map[string]any{"TOKEN": "s3cr3t"},
		"labels":      map[string]any{"traefik.http.routers.x.rule": "Host(`panel.example.com`) && s3cr3t"},
		"made_up":     "s3cr3t",
	}
	violations, err := Check(config(t, web, nil), "", f.rules)
	if err != nil || len(violations) == 0 {
		t.Fatalf("violations = %+v, err = %v", violations, err)
	}
	for _, v := range violations {
		if strings.Contains(v.Message, "s3cr3t") {
			t.Errorf("message carries a value: %q", v.Message)
		}
	}
}

func TestHashIgnoresKeyOrder(t *testing.T) {
	a, err := Hash([]byte(`{"services":{"web":{"image":"nginx","restart":"always"}},"name":"x"}`))
	if err != nil {
		t.Fatal(err)
	}
	b, _ := Hash([]byte(`{"name":"x","services":{"web":{"restart":"always","image":"nginx"}}}`))
	c, _ := Hash([]byte(`{"name":"x","services":{"web":{"restart":"no","image":"nginx"}}}`))
	if a != b || a == c || len(a) != 64 {
		t.Fatalf("hashes %s %s %s", a, b, c)
	}
}

// Final review: the panel's own files, links whose target the panel cannot
// see, nested keys and networks.
func TestReviewViolations(t *testing.T) {
	f := newFixture(t)
	dangling := filepath.Join(f.dir, "data", "link")
	if err := os.Symlink("/no/such/dir/in/the/panel", dangling); err != nil {
		t.Fatal(err)
	}
	net := func(def map[string]any) map[string]any {
		return map[string]any{"networks": map[string]any{"n": def}}
	}
	cases := []struct {
		name string
		web  map[string]any
		top  map[string]any
	}{
		{"deployment sources", map[string]any{"volumes": []any{bind(filepath.Join(f.dir, ".deployment-sources"))}}, nil},
		{"env file", map[string]any{"volumes": []any{bind(filepath.Join(f.dir, ".env"))}}, nil},
		{"deployed compose file", map[string]any{"volumes": []any{bind(filepath.Join(f.dir, "docker-compose.yml"))}}, nil},
		{"sets", map[string]any{"volumes": []any{bind(filepath.Join(f.dir, "sets"))}}, nil},
		{"deployment logs", map[string]any{"volumes": []any{bind(filepath.Join(f.dir, ".deployments"))}}, nil},
		{"dangling link", map[string]any{"volumes": []any{bind(dangling)}}, nil},
		{"deploy devices", map[string]any{"deploy": map[string]any{"resources": map[string]any{"reservations": map[string]any{"devices": []any{map[string]any{"driver": "cdi", "device_ids": []any{"nvidia.com/gpu=all"}}}}}}}, nil},
		{"unknown deploy key", map[string]any{"deploy": map[string]any{"made_up": 1}}, nil},
		{"build cache_to local", map[string]any{"build": map[string]any{"context": filepath.Join(f.dir, "src"), "cache_to": []any{"type=local,dest=/etc"}}}, nil},
		{"build cache_from local", map[string]any{"build": map[string]any{"context": filepath.Join(f.dir, "src"), "cache_from": []any{"type=local,src=/root"}}}, nil},
		{"unknown build key", map[string]any{"build": map[string]any{"context": filepath.Join(f.dir, "src"), "made_up": true}}, nil},
		{"external network", map[string]any{"networks": map[string]any{"n": nil}}, net(map[string]any{"name": "relist-c2_default", "external": true})},
		{"host network driver", map[string]any{"networks": map[string]any{"n": nil}}, net(map[string]any{"name": "relist-c1_n", "driver": "host"})},
		{"network driver_opts", map[string]any{"networks": map[string]any{"n": nil}}, net(map[string]any{"name": "relist-c1_n", "driver_opts": map[string]any{"com.docker.network.bridge.name": "docker0"}})},
		{"foreign network name", map[string]any{"networks": map[string]any{"n": nil}}, net(map[string]any{"name": "relist-c2_default"})},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			violations, err := Check(config(t, mergeImage(c.web), c.top), "", f.rules)
			if err != nil || len(violations) == 0 {
				t.Fatalf("violations = %+v, err = %v", violations, err)
			}
		})
	}
}

// A Deployment's own private Source copy is where its binds point; it is
// allowed, while another copy is not.
func TestOwnSourceCopyIsAllowed(t *testing.T) {
	f := newFixture(t)
	own := filepath.Join(f.dir, ".deployment-sources", "source-a")
	if err := os.MkdirAll(filepath.Join(own, "src", "conf"), 0o755); err != nil {
		t.Fatal(err)
	}
	rules := f.rules
	rules.SourceCopy = own
	web := mergeImage(map[string]any{
		"volumes": []any{bind(filepath.Join(own, "src", "conf"))},
		"build":   map[string]any{"context": filepath.Join(own, "src"), "cache_from": []any{"type=registry,ref=x"}},
	})
	if violations, _ := Check(config(t, web, nil), "", rules); len(violations) != 0 {
		t.Fatalf("own copy: %+v", violations)
	}
	other := mergeImage(map[string]any{"volumes": []any{bind(filepath.Join(f.dir, ".deployment-sources", "source-b", "src"))}})
	if violations, _ := Check(config(t, other, nil), "", rules); len(violations) == 0 {
		t.Fatal("another Deployment's copy was allowed")
	}
}

// Compose writes every $ in its config output as $$, so a path is checked as
// the one dockerd opens: a link called data$x must not pass as a file called
// data$$x that is not there.
func TestDollarPathsAreCheckedAsTheyMount(t *testing.T) {
	f := newFixture(t)
	outside := t.TempDir()
	link := filepath.Join(f.dir, "src", "li$nk")
	if err := os.Symlink(outside, link); err != nil {
		t.Fatal(err)
	}
	// Two dollars in a row in the real name come out as four.
	double := filepath.Join(f.dir, "src", "two$$nk")
	if err := os.Symlink(outside, double); err != nil {
		t.Fatal(err)
	}
	real := filepath.Join(f.dir, "src", "re$al")
	if err := os.Mkdir(real, 0o755); err != nil {
		t.Fatal(err)
	}
	shapes := map[string]func(path string) (web, top map[string]any){
		"bind": func(p string) (web, top map[string]any) { return map[string]any{"volumes": []any{bind(p)}}, nil },
		"env_file": func(p string) (web, top map[string]any) {
			return map[string]any{"env_file": []any{map[string]any{"path": p}}}, nil
		},
		"label_file": func(p string) (web, top map[string]any) { return map[string]any{"label_file": []any{p}}, nil },
		"secret": func(p string) (web, top map[string]any) {
			return map[string]any{"secrets": []any{map[string]any{"source": "s"}}}, map[string]any{"secrets": map[string]any{"s": map[string]any{"name": "relist-c1_s", "file": p}}}
		},
		"build context": func(p string) (web, top map[string]any) {
			return map[string]any{"build": map[string]any{"context": p}}, nil
		},
		"dockerfile": func(p string) (web, top map[string]any) {
			return map[string]any{"build": map[string]any{"context": filepath.Join(f.dir, "src"), "dockerfile": p}}, nil
		},
	}
	// As Compose prints it: the whole output with every $ doubled.
	check := func(web, top map[string]any) []Violation {
		t.Helper()
		out := bytes.ReplaceAll(config(t, mergeImage(web), top), []byte("$"), []byte("$$"))
		violations, err := Check(out, "", f.rules)
		if err != nil {
			t.Fatal(err)
		}
		return violations
	}
	for name, shape := range shapes {
		t.Run(name, func(t *testing.T) {
			for _, path := range []string{link, double, filepath.Join(link, "etc")} {
				violations := check(shape(path))
				if len(violations) == 0 {
					t.Errorf("%s leaves the Compose directory and passed", path)
					continue
				}
				if !strings.Contains(violations[0].Message, path) {
					t.Errorf("message %q does not name %s", violations[0].Message, path)
				}
				if name == "bind" && violations[0].Bind != path {
					t.Errorf("Bind = %q, want %q", violations[0].Bind, path)
				}
			}
			if violations := check(shape(real)); len(violations) != 0 {
				t.Errorf("an ordinary path with a $ was refused: %+v", violations)
			}
		})
	}
	nested := map[string]any{"volumes": []any{bind(real), map[string]any{"type": "bind", "source": filepath.Join(real, "inner"), "target": "/i"}}}
	if len(check(nested, nil)) == 0 {
		t.Error("a bind inside another passed")
	}
}

// Compose prints a byte that is not UTF-8 as U+FFFD, so what is on the disk
// under the real name cannot be looked up: such a path is no harmless missing
// one.
func TestAPathThatLostItsNameIsRefused(t *testing.T) {
	f := newFixture(t)
	path := filepath.Join(f.dir, "data", "a\uFFFDb")
	for name, web := range map[string]map[string]any{
		"bind":          {"volumes": []any{bind(path)}},
		"env_file":      {"env_file": []any{map[string]any{"path": path}}},
		"build context": {"build": map[string]any{"context": path}},
	} {
		violations, err := Check(config(t, mergeImage(web), nil), "", f.rules)
		if err != nil || len(violations) != 1 || !strings.Contains(violations[0].Message, "cannot check") {
			t.Errorf("%s: violations = %+v, err = %v", name, violations, err)
		}
	}
}

// buildx reads what Compose hands it for a build as HCL, so a ${...} or %{...}
// left in there is worked out by buildx, after this check: here to a path
// outside, a local cache and a Traefik label.
func TestABuildValueThatBuildxWouldWorkOutIsRefused(t *testing.T) {
	f := newFixture(t)
	src := filepath.Join(f.dir, "src")
	up := `$${"\u002e\u002e\u002f\u002e\u002e"}`
	build := func(more map[string]any) map[string]any {
		out := map[string]any{"context": src}
		for k, v := range more {
			out[k] = v
		}
		return map[string]any{"image": "relist-c1-web", "build": out}
	}
	for name, web := range map[string]map[string]any{
		"context":            build(map[string]any{"context": src + "/" + up}),
		"context, directive": build(map[string]any{"context": src + "/%{ if true }x%{ endif }"}),
		"dockerfile":         build(map[string]any{"dockerfile": up + "/x"}),
		"additional context": build(map[string]any{"additional_contexts": map[string]any{"x": src + "/" + up}}),
		"cache_to":           build(map[string]any{"cache_to": []any{`type=loc$${"al"},dest=/srv`}}),
		"network":            build(map[string]any{"network": `$${"host"}`}),
		"label key":          build(map[string]any{"labels": map[string]any{`tra$${"efik"}.enable`: "true"}}),
		"tag":                build(map[string]any{"tags": []any{`relist-c1-$${"x"}`}}),
		"secret":             build(map[string]any{"secrets": []any{map[string]any{"source": "s"}}}),
		"image":              {"image": `relist-c1-$${"x"}`, "build": map[string]any{"context": src}},
	} {
		top := map[string]any{"secrets": map[string]any{"s": map[string]any{"file": filepath.Join(f.dir, "data", up)}}}
		violations, err := Check(config(t, web, top), "", f.rules)
		if err != nil || len(violations) != 1 || !strings.Contains(violations[0].Message, "buildx") {
			t.Errorf("%s: violations = %+v, err = %v", name, violations, err)
		}
	}

	// Compose hands buildx the real directory of the Dockerfile, so a link in
	// the Source can bring in a name the Compose file does not show.
	if err := os.MkdirAll(filepath.Join(src, `${lower("X")}`), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(`${lower("X")}`, filepath.Join(src, "docker")); err != nil {
		t.Fatal(err)
	}
	for name, web := range map[string]map[string]any{
		"dockerfile through a link": build(map[string]any{"dockerfile": "docker/Dockerfile"}),
		"context through a link":    build(map[string]any{"context": src + "/docker", "dockerfile_inline": "FROM alpine"}),
	} {
		violations, err := Check(config(t, web, nil), "", f.rules)
		if err != nil || len(violations) != 1 || !strings.Contains(violations[0].Message, "buildx") {
			t.Errorf("%s: violations = %+v, err = %v", name, violations, err)
		}
	}

	// Compose escapes the ${ in these two itself, a $ alone is only a $, and
	// nothing outside the build goes through buildx, a secret's label included.
	web := build(map[string]any{
		"args":              map[string]any{"A": "$${HOME}"},
		"dockerfile_inline": "FROM alpine\nRUN echo $${HOME}\n",
		"labels":            map[string]any{"a": "x$$y"},
	})
	web["command"] = []any{"sh", "-c", "echo $${HOME}"}
	web["build"].(map[string]any)["secrets"] = []any{map[string]any{"source": "s"}}
	top := map[string]any{"secrets": map[string]any{"s": map[string]any{"file": filepath.Join(f.dir, "data", "s"), "labels": map[string]any{"a": "$${b}"}}}}
	if violations, err := Check(config(t, web, top), "", f.rules); err != nil || len(violations) != 0 {
		t.Errorf("allowed: violations = %+v, err = %v", violations, err)
	}
}

// An include reached through a Source file is checked like the top file's.
func TestIncludeInsideASourceFile(t *testing.T) {
	f := newFixture(t)
	write := func(rel, content string) {
		if err := os.WriteFile(filepath.Join(f.dir, rel), []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("src/a.yml", "include:\n  - path: b.yml\n    env_file: /var/lib/relist-panel/.composes/2/.env\n")
	write("src/ok.yml", "include: [c.yml]\nservices: {x: {extends: {file: d.yml, service: x}}}\n")
	write("src/b.yml", plainYAML)
	write("src/c.yml", plainYAML)
	write("src/d.yml", plainYAML)
	raw := config(t, map[string]any{"image": "nginx"}, nil)
	if violations, _ := Check(raw, "include: [src/a.yml]\nservices: {web: {image: nginx}}", f.rules); len(violations) == 0 {
		t.Fatal("a nested include reading another Compose's .env passed")
	}
	if violations, _ := Check(raw, "include: [src/ok.yml]\nservices: {web: {image: nginx}}", f.rules); len(violations) != 0 {
		t.Fatalf("nested relative includes: %+v", violations)
	}
}

// A com.docker.* label would make a container, volume or network pass as
// another Compose's: the panel finds them by com.docker.compose.project.
func TestDockerLabelsAreRefused(t *testing.T) {
	f := newFixture(t)
	for name, c := range map[string]struct{ web, top map[string]any }{
		"service": {map[string]any{"labels": map[string]any{"com.docker.compose.project": "relist-c2"}}, nil},
		"volume":  {map[string]any{"volumes": []any{map[string]any{"type": "volume", "source": "v", "target": "/v"}}}, map[string]any{"volumes": map[string]any{"v": map[string]any{"name": "relist-c1_v", "labels": map[string]any{"com.docker.compose.project": "relist-c2"}}}}},
		"network": {map[string]any{"networks": map[string]any{"n": nil}}, map[string]any{"networks": map[string]any{"n": map[string]any{"name": "relist-c1_n", "labels": map[string]any{"com.docker.compose.project": "relist-c2"}}}}},
	} {
		t.Run(name, func(t *testing.T) {
			if violations, _ := Check(config(t, mergeImage(c.web), c.top), "", f.rules); len(violations) == 0 {
				t.Fatal("no violation")
			}
		})
	}
	ok := mergeImage(map[string]any{"labels": map[string]any{"com.example.owner": "panel.example.com"}})
	if violations, _ := Check(config(t, ok, nil), "", f.rules); len(violations) != 0 {
		t.Fatalf("an ordinary label: %+v", violations)
	}
}

func TestHandWrittenTraefikLabelPointsToDomains(t *testing.T) {
	f := newFixture(t)
	web := map[string]any{"image": "nginx", "labels": map[string]any{"traefik.http.routers.x.rule": "Host(`app.example.com`)"}}
	violations, err := Check(config(t, web, nil), "", f.rules)
	if err != nil || len(violations) != 1 {
		t.Fatalf("violations = %+v, err = %v", violations, err)
	}
	if !strings.Contains(violations[0].Message, "Domains tab") {
		t.Errorf("message %q does not point to the Domains tab", violations[0].Message)
	}
}

// The panel reaches its Registry as relist-registry on the shared network and
// sends the system login there, so no Compose may answer to that name on it.
func TestRegistryNameOnTheSharedNetworkIsRefused(t *testing.T) {
	f := newFixture(t)
	shared := func(extra map[string]any) map[string]any {
		web := map[string]any{"networks": map[string]any{"relist-network": extra}}
		return mergeImage(web)
	}
	for name, doc := range map[string]map[string]any{
		"alias":          {"web": shared(map[string]any{"aliases": []any{"relist-registry"}})},
		"alias any case": {"web": shared(map[string]any{"aliases": []any{"Relist-Registry."}})},
		"container name": {"web": mergeImage(map[string]any{"container_name": "relist-registry", "networks": map[string]any{"relist-network": nil}})},
		"service name":   {"relist-registry": shared(nil)},
	} {
		t.Run(name, func(t *testing.T) {
			top := ordinaryTop()
			top["name"] = "relist-c1"
			top["services"] = doc
			raw, _ := json.Marshal(top)
			violations, err := Check(raw, "", f.rules)
			if err != nil || len(violations) == 0 {
				t.Fatalf("violations = %+v, err = %v", violations, err)
			}
			if !strings.Contains(violations[0].Message, "relist-registry") {
				t.Errorf("message %q does not name relist-registry", violations[0].Message)
			}
		})
	}
}

// The name is the panel's only on the shared network: a Compose's own
// network may use it.
func TestRegistryNameOnAnOwnNetworkPasses(t *testing.T) {
	f := newFixture(t)
	doc := map[string]any{"name": "relist-c1",
		"services": map[string]any{"relist-registry": map[string]any{"image": "registry:3", "networks": map[string]any{"default": map[string]any{"aliases": []any{"relist-registry"}}}}},
		"networks": map[string]any{"default": map[string]any{"name": "relist-c1_default"}}}
	raw, _ := json.Marshal(doc)
	violations, err := Check(raw, "", f.rules)
	if err != nil || len(violations) != 0 {
		t.Fatalf("violations = %+v, err = %v", violations, err)
	}
}

// A Database answers on relist-network as relist-db-<n> and <slug>.db.internal;
// a Compose answering to either would receive its connections and passwords.
func TestPolicyRefusesDatabaseNames(t *testing.T) {
	f := newFixture(t)
	shared := func(extra map[string]any) map[string]any {
		return mergeImage(map[string]any{"networks": map[string]any{"relist-network": extra}})
	}
	for name, doc := range map[string]map[string]any{
		"service name":        {"relist-db-3": shared(nil)},
		"container name":      {"web": mergeImage(map[string]any{"container_name": "relist-db-3", "networks": map[string]any{"relist-network": nil}})},
		"alias":               {"web": shared(map[string]any{"aliases": []any{"shop.db.internal"}})},
		"alias any case, dot": {"web": shared(map[string]any{"aliases": []any{"SHOP.DB.INTERNAL."}})},
		"stable name alias":   {"web": shared(map[string]any{"aliases": []any{"Relist-DB-12."}})},
	} {
		t.Run(name, func(t *testing.T) {
			top := ordinaryTop()
			top["name"] = "relist-c1"
			top["services"] = doc
			raw, _ := json.Marshal(top)
			violations, err := Check(raw, "", f.rules)
			if err != nil || len(violations) == 0 {
				t.Fatalf("violations = %+v, err = %v", violations, err)
			}
			if !strings.Contains(violations[0].Message, "is reserved for the panel's Databases") {
				t.Errorf("message = %q", violations[0].Message)
			}
		})
	}
}

func TestPolicyAllowsDbNameOffSharedNetwork(t *testing.T) {
	f := newFixture(t)
	own := map[string]any{"image": "postgres:16", "networks": map[string]any{"default": map[string]any{"aliases": []any{"shop.db.internal"}}}}
	doc := map[string]any{"name": "relist-c1",
		"services": map[string]any{"relist-db-3": own},
		"networks": map[string]any{"default": map[string]any{"name": "relist-c1_default"}}}
	raw, _ := json.Marshal(doc)
	if violations, err := Check(raw, "", f.rules); err != nil || len(violations) != 0 {
		t.Fatalf("own network: violations = %+v, err = %v", violations, err)
	}
	top := ordinaryTop()
	top["name"] = "relist-c1"
	top["services"] = map[string]any{"web": mergeImage(map[string]any{"networks": map[string]any{"relist-network": map[string]any{"aliases": []any{"db.internal.example", "relist-db-x", "relist-db-3-old"}}}})}
	raw, _ = json.Marshal(top)
	if violations, err := Check(raw, "", f.rules); err != nil || len(violations) != 0 {
		t.Fatalf("near misses: violations = %+v, err = %v", violations, err)
	}
}

// buildx takes a context for an address only in the spellings it can fetch.
// Any other it cleans and opens as a directory, below the panel's own working
// directory when it is not absolute.
func TestAContextThatIsNotSurelyFetchedIsCheckedAsAPath(t *testing.T) {
	f := newFixture(t)
	src := filepath.Join(f.dir, "src")
	named := func(value string) map[string]any {
		return map[string]any{"context": src, "additional_contexts": map[string]any{"x": value}}
	}
	for _, value := range []string{
		"cwd:///etc",
		"cwd://" + src,
		f.dir + "/x://../../2",
		src + "/x://y",
		"x://../etc",
		"git@foo/../etc",
		"github.com/../../etc",
		"git://%zz/../../etc",
		"ssh://%zz/../../etc",
		"HTTPS://../../etc",
		"service:/../etc",
		"docker-image:/../etc",
		"git@foo/..",
		"git@/..",
		"git@foo#/../../etc",
	} {
		for place, build := range map[string]map[string]any{"context": {"context": value}, "additional context": named(value)} {
			if place == "additional context" && strings.HasPrefix(value, "service:") {
				continue // Compose looks for a Service of that name
			}
			if violations, err := Check(config(t, map[string]any{"build": build}, nil), "", f.rules); err != nil || len(violations) != 1 {
				t.Errorf("%s %s: violations = %+v, err = %v, want one", place, value, violations, err)
			}
		}
	}
	// As the build's own context buildx reads this one as a directory.
	if violations, _ := Check(config(t, map[string]any{"build": map[string]any{"context": "docker-image://../../etc"}}, nil), "", f.rules); len(violations) != 1 {
		t.Errorf("docker-image context: violations = %+v, want one", violations)
	}
	// Compose prints no context for an empty Variable, and buildx then takes
	// its own working directory.
	for _, build := range []map[string]any{{"context": ""}, {"dockerfile_inline": "FROM alpine"}, {"dockerfile": "/etc/passwd"}} {
		violations, _ := Check(config(t, map[string]any{"build": build}, nil), "", f.rules)
		if len(violations) != 1 || !strings.Contains(violations[0].Message, "context is empty") {
			t.Errorf("%v: violations = %+v, want an empty context", build, violations)
		}
	}
	// Compose leaves the Dockerfile's path alone next to a context with ://.
	if violations, _ := Check(config(t, map[string]any{"build": map[string]any{"context": src + "/x://..", "dockerfile": "cwd:///etc/passwd"}}, nil), "", f.rules); len(violations) == 0 {
		t.Error("a cwd:// Dockerfile next to a context with :// passes")
	}

	for _, value := range []string{
		"https://github.com/example/app.git#main:sub",
		"https://example.com/context.tar.gz",
		"http://example.com/app.git",
		"git://example.com/app.git",
		"ssh://git@example.com:2222/app.git",
		"git@github.com:example/app.git#v1",
		"github.com/example/app",
	} {
		for place, build := range map[string]map[string]any{"context": {"context": value}, "additional context": named(value)} {
			if violations, err := Check(config(t, map[string]any{"build": build}, nil), "", f.rules); err != nil || len(violations) != 0 {
				t.Errorf("%s %s: violations = %+v, err = %v, want none", place, value, violations, err)
			}
		}
	}
	if violations, _ := Check(config(t, map[string]any{"build": named("oci-layout:///etc")}, nil), "", f.rules); len(violations) != 1 {
		t.Errorf("an image layout outside: violations = %+v, want one", violations)
	}
	for _, value := range []string{"docker-image://alpine:3", "service:db", "target:db", "oci-layout://" + src + "/layout"} {
		if violations, err := Check(config(t, map[string]any{"build": named(value)}, nil), "", f.rules); err != nil || len(violations) != 0 {
			t.Errorf("additional context %s: violations = %+v, err = %v, want none", value, violations, err)
		}
	}
}

// The kernel takes a .. after a link from where the link leads. Compose
// cleans a relative path as text, and leaves an absolute one as it is.
func TestDotsAfterALinkAreFollowed(t *testing.T) {
	f := newFixture(t)
	other := filepath.Join(filepath.Dir(f.dir), "2")
	for _, dir := range []string{filepath.Join(other, "data"), filepath.Join(f.dir, "data", "sub", "deep")} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	for link, target := range map[string]string{"out": filepath.Join(other, "data"), "in": "sub/deep"} {
		if err := os.Symlink(target, filepath.Join(f.dir, "data", link)); err != nil {
			t.Fatal(err)
		}
	}
	src := filepath.Join(f.dir, "src")
	places := func(path string) map[string][]byte {
		file := map[string]any{"s": map[string]any{"file": path}}
		use := []any{map[string]any{"source": "s"}}
		return map[string][]byte{
			"env_file":           config(t, map[string]any{"image": "nginx", "env_file": []any{map[string]any{"path": path}}}, nil),
			"label_file":         config(t, map[string]any{"image": "nginx", "label_file": []any{path}}, nil),
			"secret":             config(t, map[string]any{"image": "nginx", "secrets": use}, map[string]any{"secrets": file}),
			"config":             config(t, map[string]any{"image": "nginx", "configs": use}, map[string]any{"configs": file}),
			"bind":               config(t, map[string]any{"image": "nginx", "volumes": []any{bind(path)}}, nil),
			"build secret":       config(t, map[string]any{"build": map[string]any{"context": src, "secrets": use}}, map[string]any{"secrets": file}),
			"context":            config(t, map[string]any{"build": map[string]any{"context": path}}, nil),
			"dockerfile":         config(t, map[string]any{"build": map[string]any{"context": src, "dockerfile": path}}, nil),
			"additional context": config(t, map[string]any{"build": map[string]any{"context": src, "additional_contexts": map[string]any{"x": path}}}, nil),
		}
	}
	data := f.dir + "/data/"
	for _, path := range []string{data + "out/../.env", data + "in/../../sub/../out/../x", data + "sub/../out/.././x",
		// These end at a link once cleaned as text, which dockerd and Compose do too.
		data + "in/../out/x", data + "not-yet/../out/x", data + "not-yet/../out/../x"} {
		for place, raw := range places(path) {
			violations, err := Check(raw, "", f.rules)
			if err != nil || len(violations) != 1 || !strings.Contains(violations[0].Message, "outside the Compose directory") {
				t.Errorf("%s %s: violations = %+v, err = %v", place, path, violations, err)
			}
		}
	}
	// Nor may they lead to the panel's own files, to the whole directory, or
	// past a link that cannot be followed.
	for link, target := range map[string]string{"up": "../src", "dead": "/not/here"} {
		if err := os.Symlink(target, filepath.Join(f.dir, "data", link)); err != nil {
			t.Fatal(err)
		}
	}
	for path, want := range map[string]map[string]string{
		data + "up/../.ssh/id":                   {"env_file": "own files", "bind": "own files", "additional context": "own files"},
		data + "up/../sets":                      {"bind": "own files", "additional context": "own files"},
		data + "up/../.deployment-sources/9/src": {"bind": "own files", "additional context": "own files"},
		data + "up/..":                           {"env_file": "whole Compose directory", "bind": "own files", "build secret": "whole Compose directory"},
		data + "dead/../x":                       {"env_file": "cannot follow", "bind": "cannot follow", "context": "cannot follow"},
	} {
		all := places(path)
		for place, message := range want {
			violations, err := Check(all[place], "", f.rules)
			if err != nil || len(violations) != 1 || !strings.Contains(violations[0].Message, message) {
				t.Errorf("%s %s: violations = %+v, err = %v, want %q", place, path, violations, err, message)
			}
		}
	}
	// Dots that stay inside, after a link or not, are no reason to refuse.
	for _, path := range []string{data + "in/../file", data + "sub/../file", data + "not-yet/../file", data + "//./file"} {
		for place, raw := range places(path) {
			if violations, err := Check(raw, "", f.rules); err != nil || len(violations) != 0 {
				t.Errorf("%s %s: violations = %+v, err = %v, want none", place, path, violations, err)
			}
		}
	}
	// A Dockerfile next to its context is written with dots.
	web := map[string]any{"build": map[string]any{"context": src + "/app", "dockerfile": "../docker/Dockerfile"}}
	if violations, err := Check(config(t, web, nil), "", f.rules); err != nil || len(violations) != 0 {
		t.Errorf("dockerfile next to the context: violations = %+v, err = %v, want none", violations, err)
	}
}

// Compose writes a build's secret as the text id=...,type=file,src=..., and
// buildx reads it as CSV, where the last src counts.
func TestABuildSecretCannotNameAnotherFile(t *testing.T) {
	f := newFixture(t)
	data := filepath.Join(f.dir, "data")
	check := func(file string, use map[string]any, builds bool) []Violation {
		t.Helper()
		use["source"] = "s"
		web := map[string]any{"image": "relist-c1-web", "secrets": []any{use}}
		if builds {
			web = map[string]any{"image": "relist-c1-web", "build": map[string]any{"context": filepath.Join(f.dir, "src"), "secrets": []any{use}}}
		}
		violations, err := Check(config(t, web, map[string]any{"secrets": map[string]any{"s": map[string]any{"file": file}}}), "", f.rules)
		if err != nil {
			t.Fatal(err)
		}
		return violations
	}
	for _, name := range []string{"x,src=/etc/passwd", `x"`, "x\n", "x\ry"} {
		if violations := check(data+"/"+name, map[string]any{}, true); len(violations) != 1 {
			t.Errorf("file %q: violations = %+v, want one", name, violations)
		}
		if violations := check(data+"/x", map[string]any{"target": name}, true); len(violations) != 1 {
			t.Errorf("target %q: violations = %+v, want one", name, violations)
		}
	}
	if violations := check(data+"/x", map[string]any{"target": "npm token=1"}, true); len(violations) != 0 {
		t.Errorf("an ordinary build secret: violations = %+v, want none", violations)
	}
	// A running Container gets its secret as a bind, not through that text.
	if violations := check(data+"/a,b", map[string]any{}, false); len(violations) != 0 {
		t.Errorf("a service's secret: violations = %+v, want none", violations)
	}
}

// Compose binds config.File for a config with neither content nor environment,
// and with no file either that is its own working directory. An Editor's empty
// Variable leaves such a config behind.
func TestAnEmptyConfigIsRefused(t *testing.T) {
	f := newFixture(t)
	for _, key := range []string{"configs", "secrets"} {
		use := map[string]any{key: []any{map[string]any{"source": "c"}}}
		check := func(def map[string]any) []Violation {
			t.Helper()
			violations, err := Check(config(t, use, map[string]any{key: map[string]any{"c": def}}), "", f.rules)
			if err != nil {
				t.Fatal(err)
			}
			return violations
		}
		for _, def := range []map[string]any{
			{"name": "relist-c1_c"},
			{"name": "relist-c1_c", "file": ""},
			{"name": "relist-c1_c", "content": "", "environment": ""},
		} {
			if got := check(def); len(got) != 1 || !strings.Contains(got[0].Message, "c is empty") {
				t.Errorf("%s %v: violations = %+v, want an empty one", key, def, got)
			}
		}
		for _, def := range []map[string]any{
			{"name": "relist-c1_c", "content": "hello"},
			{"name": "relist-c1_c", "file": filepath.Join(f.dir, "src", "c.conf")},
			{"name": "c", "external": true}, // Compose refuses it itself
		} {
			if got := check(def); len(got) != 0 {
				t.Errorf("%s %v: violations = %+v, want none", key, def, got)
			}
		}
	}
	// One that no Service uses is never mounted.
	unused := map[string]any{"configs": map[string]any{"c": map[string]any{"name": "relist-c1_c"}}}
	if got, _ := Check(config(t, map[string]any{"image": "nginx"}, unused), "", f.rules); len(got) != 0 {
		t.Errorf("an unused config: violations = %+v, want none", got)
	}
}

// buildx reads <dockerfile>.rego in the panel's own Container, through a link
// too, and tells the lines it cannot parse in the build log.
func TestABuildPolicyFileMayNotLeadOutside(t *testing.T) {
	f := newFixture(t)
	src := filepath.Join(f.dir, "src")
	outside := filepath.Join(filepath.Dir(f.dir), "2", ".env")
	link := func(target, name string) {
		t.Helper()
		if err := os.Symlink(target, filepath.Join(src, name)); err != nil {
			t.Fatal(err)
		}
	}
	for _, file := range []string{outside, filepath.Join(f.dir, ".env"), filepath.Join(src, "rules"), filepath.Join(src, "plain.rego")} {
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte("package docker"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	link(outside, "out.rego")
	link("../.env", "own.rego")
	link("/no/such/place", "dead.rego")
	link("rules", "inside.rego")
	check := func(build map[string]any) []Violation {
		t.Helper()
		violations, err := Check(config(t, map[string]any{"build": build}, nil), "", f.rules)
		if err != nil {
			t.Fatal(err)
		}
		return violations
	}
	for dockerfile, want := range map[string]string{
		"out":        "outside the Compose directory",
		src + "/out": "outside the Compose directory",
		"../src/out": "outside the Compose directory",
		"own":        "own files",
		"dead":       "cannot follow",
		"inside":     "",
		"plain":      "",
		"none":       "",
	} {
		got := check(map[string]any{"context": src, "dockerfile": dockerfile})
		if want == "" && len(got) != 0 || want != "" && (len(got) != 1 || !strings.Contains(got[0].Message, "build policy") || !strings.Contains(got[0].Message, want)) {
			t.Errorf("dockerfile %s: violations = %+v, want %q", dockerfile, got, want)
		}
	}

	// buildx takes dockerfile when there is no Dockerfile, and Dockerfile when
	// none is named.
	link(outside, "dockerfile.rego")
	for _, build := range []map[string]any{{"context": src, "dockerfile": "Dockerfile"}, {"context": src}} {
		if got := check(build); len(got) != 1 || !strings.Contains(got[0].Message, "dockerfile.rego is outside") {
			t.Errorf("%v: violations = %+v, want dockerfile.rego outside", build, got)
		}
	}
	// An inline Dockerfile is a file of buildx's own, with nothing beside it.
	if got := check(map[string]any{"context": src, "dockerfile_inline": "FROM alpine"}); len(got) != 0 {
		t.Errorf("inline: violations = %+v, want none", got)
	}

	// Compose takes the last name of an absolute path a second time when a
	// slash follows it, so <src>/out/ is <src>/out/out.
	for _, dockerfile := range []string{src + "/out/", src + "/x/..", src + "/."} {
		if got := check(map[string]any{"context": src, "dockerfile": dockerfile}); len(got) != 1 || !strings.Contains(got[0].Message, "does not end in the name of a file") {
			t.Errorf("dockerfile %s: violations = %+v, want one on its last name", dockerfile, got)
		}
	}
}

// buildx fetches the context, but opens an absolute Dockerfile, and the
// policy file beside it, on the panel's side.
func TestTheDockerfileOfAFetchedContextIsChecked(t *testing.T) {
	f := newFixture(t)
	src := filepath.Join(f.dir, "src")
	outside := filepath.Join(filepath.Dir(f.dir), "2")
	f.put(t, "../2/.env", "A=1\n")
	f.put(t, "../2/x.rego", "package docker\n")
	f.link(t, outside, "src/out")
	f.link(t, outside+"/x.rego", "src/own.rego")
	for _, context := range []string{"https://github.com/example/app.git", "git@github.com:example/app.git", "https://example.com/app.tar.gz"} {
		for dockerfile, want := range map[string]string{
			outside + "/.env":                 "outside the Compose directory",
			src + "/out/.env":                 "outside the Compose directory",
			src + "/own":                      "build policy",
			src + "/":                         "does not end in the name of a file",
			"cwd://" + outside + "/.env":      "neither a path nor an address",
			"cwd://Dockerfile":                "neither a path nor an address",
			"file://" + outside + "/.env":     "neither a path nor an address",
			"../../../" + src + "/out/.env":   "leads out of",
			"https://example.com/../../a/b":   "leads out of",
			"":                                "",
			"Dockerfile":                      "",
			"docker/prod..old/Dockerfile":     "",
			src + "/Dockerfile":               "",
			"https://example.com/Dockerfile":  "",
			"http://example.com/a/Dockerfile": "",
		} {
			build := map[string]any{"context": context}
			if dockerfile != "" {
				build["dockerfile"] = dockerfile
			}
			violations, err := Check(config(t, map[string]any{"build": build}, nil), "", f.rules)
			if err != nil || want == "" && len(violations) != 0 || want != "" && (len(violations) != 1 || !strings.Contains(violations[0].Message, want)) {
				t.Errorf("%s with %s: violations = %+v, err = %v, want %q", context, dockerfile, violations, err, want)
			}
		}
	}
}

// Compose runs a job's Container too, and grows such keys.
func TestATopLevelKeyThePolicyDoesNotKnowIsRefused(t *testing.T) {
	f := newFixture(t)
	for key, value := range map[string]any{
		"jobs":   map[string]any{"j": map[string]any{"image": "x", "privileged": true}},
		"models": map[string]any{"m": map[string]any{"model": "ai/x"}},
		"later":  "x",
	} {
		violations, err := Check(config(t, map[string]any{"image": "nginx"}, map[string]any{key: value}), "", f.rules)
		if err != nil || len(violations) != 1 || violations[0].Message != key+" is not a key the policy knows" {
			t.Errorf("%s: violations = %+v, err = %v, want one", key, violations, err)
		}
	}
	known := map[string]any{"networks": map[string]any{}, "volumes": nil, "configs": map[string]any{}, "secrets": map[string]any{}, "x-mine": map[string]any{"a": 1}, "jobs": map[string]any{}}
	if violations, err := Check(config(t, map[string]any{"image": "nginx"}, known), "", f.rules); err != nil || len(violations) != 0 {
		t.Errorf("known keys: violations = %+v, err = %v, want none", violations, err)
	}
}

// buildx reads a cache entry as CSV, with its keys in any case.
func TestALocalBuildCacheIsRefusedHoweverItIsWritten(t *testing.T) {
	f := newFixture(t)
	for _, key := range []string{"cache_from", "cache_to"} {
		for entry, want := range map[string]string{
			"type=local,src=/x":                      "build " + key + " of type local is not allowed",
			"TYPE=local,src=/x":                      "build " + key + " of type local is not allowed",
			"src=/x,Type=local":                      "build " + key + " of type local is not allowed",
			"type=registry,type=local,src=/x":        "build " + key + " of type local is not allowed",
			`"type=local",src=/x`:                    "the policy cannot read",
			`"ty""pe=local"`:                         "the policy cannot read",
			"type=registry\ntype=local":              "the policy cannot read",
			"type=later,src=/x":                      "of a type the policy does not know",
			"src=/x":                                 "of a type the policy does not know",
			"registry.example.com/app:cache":         "",
			"type=registry,ref=r.example.com/a:c":    "",
			"TYPE=registry,ref=r/a,mode=max":         "",
			"type=inline":                            "",
			"type=gha,scope=a":                       "",
			"type=s3,region=a,bucket=b,name=local":   "",
			"type=azblob,name=a,account_url=https:x": "",
			"type=registry,ref=r/type=local":         "",
		} {
			web := map[string]any{"build": map[string]any{"context": filepath.Join(f.dir, "src"), key: []any{entry}}}
			violations, err := Check(config(t, web, nil), "", f.rules)
			if err != nil || want == "" && len(violations) != 0 || want != "" && (len(violations) != 1 || !strings.Contains(violations[0].Message, want)) {
				t.Errorf("%s %q: violations = %+v, err = %v, want %q", key, entry, violations, err, want)
			}
		}
	}
}

// buildx cuts the digest and the tag off an image layout before it opens it.
func TestAnImageLayoutIsCheckedWithoutItsTag(t *testing.T) {
	f := newFixture(t)
	src := filepath.Join(f.dir, "src")
	digest := "@sha256:" + strings.Repeat("a", 64)
	for layout, want := range map[string]string{
		"/etc":                          "outside the Compose directory",
		"/etc:v1":                       "outside the Compose directory",
		"/etc" + digest:                 "outside the Compose directory",
		"/etc:/.." + src:                "is not an image layout",
		"/etc:v1/../.." + src:           "is not an image layout",
		"/etc@x/../.." + src:            "is not an image layout",
		src + ":a:b":                    "is not an image layout",
		src + "@sha256:x":               "is not an image layout",
		src + ":":                       "is not an image layout",
		src + digest + ":v1":            "is not an image layout",
		src + "/../..":                  "outside the Compose directory",
		"src":                           "not an absolute path",
		src + "/layout":                 "",
		src + "/layout:v1.0":            "",
		src + "/layout" + digest:        "",
		src + "/layout:latest" + digest: "",
	} {
		web := map[string]any{"build": map[string]any{"context": src, "additional_contexts": map[string]any{"x": "oci-layout://" + layout}}}
		violations, err := Check(config(t, web, nil), "", f.rules)
		if err != nil || want == "" && len(violations) != 0 || want != "" && (len(violations) != 1 || !strings.Contains(violations[0].Message, want)) {
			t.Errorf("%s: violations = %+v, err = %v, want %q", layout, violations, err, want)
		}
	}
}

// buildx writes every string in Unicode's composed form (NFC) before it opens
// a path: the Kelvin sign becomes a K, which may be a link to anywhere.
func TestABuildPathThatBuildxWouldRenameIsRefused(t *testing.T) {
	f := newFixture(t)
	src := filepath.Join(f.dir, "src")
	f.put(t, "src/\u212a/Dockerfile", "FROM alpine\n")
	f.link(t, "\u212a", "src/link")
	const renamed = "a character in its name that buildx would replace"
	secret := map[string]any{"secrets": map[string]any{"s": map[string]any{"file": src + "/\u212a/key"}}}
	for name, c := range map[string]struct {
		build map[string]any
		want  string
	}{
		"context":               {map[string]any{"context": src + "/\u212a", "dockerfile_inline": "FROM alpine"}, renamed},
		"dockerfile":            {map[string]any{"context": src, "dockerfile": "\u212a/Dockerfile"}, renamed},
		"dockerfile, link":      {map[string]any{"context": src, "dockerfile": "link/Dockerfile"}, renamed},
		"additional context":    {map[string]any{"context": src, "additional_contexts": map[string]any{"x": src + "/e\u0301"}}, renamed},
		"image layout":          {map[string]any{"context": src, "additional_contexts": map[string]any{"x": "oci-layout://" + src + "/\u212a:v1"}}, renamed},
		"secret":                {map[string]any{"context": src, "secrets": []any{map[string]any{"source": "s"}}}, renamed},
		"composed":              {map[string]any{"context": src + "/\u00e9 \u0e17\u0e35\u0e48\u0e2d\u0e22\u0e39\u0e48 \u65e5\u672c", "dockerfile_inline": "FROM alpine"}, ""},
		"not a path of its own": {map[string]any{"context": src, "args": map[string]any{"A": "\u212a"}}, ""},
	} {
		violations, err := Check(config(t, map[string]any{"build": c.build}, secret), "", f.rules)
		if err != nil || c.want == "" && len(violations) != 0 || c.want != "" && (len(violations) != 1 || !strings.Contains(violations[0].Message, c.want)) {
			t.Errorf("%s: violations = %+v, err = %v, want %q", name, violations, err, c.want)
		}
	}
	// A bind is dockerd's, which opens the name as it is.
	web := map[string]any{"image": "nginx", "volumes": []any{bind(src + "/\u212a")}}
	if violations, _ := Check(config(t, web, nil), "", f.rules); len(violations) != 0 {
		t.Errorf("bind: violations = %+v, want none", violations)
	}
}
