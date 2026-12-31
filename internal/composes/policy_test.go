package composes

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"relist-panel/internal/dockernet"
	"relist-panel/internal/domains"
)

// policyConfig is a resolved config binding src/conf through path, with
// its env file at envFile.
func policyConfig(path, envFile string) []byte {
	return []byte(fmt.Sprintf(`{"name":"relist-c1","services":{"web":{"image":"nginx","env_file":[{"path":%q}],"volumes":[{"type":"bind","source":%q,"target":"/c"}]}}}`, envFile, path))
}

// The same saved config hashes the same however it was staged and whichever
// Deployment's private Source copy it points at.
func TestPolicyHashIsStableAcrossStagingAndSourceCopies(t *testing.T) {
	svc, runner, target, _ := newDeployService(t, "services: {web: {image: nginx}}\n")
	dir := ComposeDir(target.Request)
	hashes := []string{}
	for _, copy := range []string{"source-a", "source-b"} {
		target.SourceDir = filepath.Join(dir, ".deployment-sources", copy)
		runner.onConfig = func(req RunRequest) {
			runner.config = policyConfig(filepath.Join(dir, ".deployment-sources", copy, "src", "conf"), req.EnvFilePath)
		}
		result, err := svc.EvaluatePolicy(context.Background(), target)
		if err != nil {
			t.Fatal(err)
		}
		if len(result.Violations) != 0 {
			t.Fatalf("violations = %+v", result.Violations)
		}
		hashes = append(hashes, result.Hash)
	}
	if hashes[0] != hashes[1] || hashes[0] == "" {
		t.Fatalf("hashes = %v", hashes)
	}
	entries, _ := os.ReadDir(dir)
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), ".policy-") {
			t.Errorf("staging left behind: %s", entry.Name())
		}
	}
}

func TestApprovalMatchesOnlyItsHash(t *testing.T) {
	svc, runner, target, _ := newDeployService(t, "services: {web: {image: nginx}}\n")
	runner.config = []byte(`{"name":"relist-c1","services":{"web":{"image":"nginx","privileged":true}}}`)
	result, err := svc.EvaluatePolicy(context.Background(), target)
	if err != nil || len(result.Violations) != 1 || result.Approved {
		t.Fatalf("result = %+v, %v", result, err)
	}
	if err := svc.Approve(context.Background(), target.Compose.ID, result.Hash, 0); err != nil {
		t.Fatal(err)
	}
	if again, _ := svc.EvaluatePolicy(context.Background(), target); !again.Approved {
		t.Fatal("approval did not match its hash")
	}
	runner.config = []byte(`{"name":"relist-c1","services":{"web":{"image":"nginx:2","privileged":true}}}`)
	if changed, _ := svc.EvaluatePolicy(context.Background(), target); changed.Approved {
		t.Fatal("approval matched a changed config")
	}
}

func TestPolicyEvaluationErrorIsAnError(t *testing.T) {
	svc, runner, target, _ := newDeployService(t, "services: {web: {image: nginx}}\n")
	runner.configErr = fmt.Errorf("invalid compose project")
	if _, err := svc.EvaluatePolicy(context.Background(), target); err == nil {
		t.Fatal("a config failure was not an error")
	}
}

// The Volume Explorer opens a Volume of the deployed file only when no
// violation names it, or for an approver when the config is approved.
func TestVolumeAllowed(t *testing.T) {
	svc, runner, target, db := newDeployService(t, "services: {web: {image: nginx}}\n")
	if _, err := db.Exec("INSERT INTO users (id, email, password_hash, is_admin, created_at) VALUES (1, 'owner@example.com', 'x', 1, 1)"); err != nil {
		t.Fatal(err)
	}
	dir := ComposeDir(target.Request)
	runner.config = []byte(fmt.Sprintf(`{"name":"x","services":{"web":{"image":"nginx","volumes":[
		{"type":"bind","source":"/etc","target":"/e"},
		{"type":"bind","source":%q,"target":"/d"},
		{"type":"volume","source":"open","target":"/o"},
		{"type":"volume","source":"root","target":"/r"}]}},
		"volumes":{"open":{"name":"%s_open"},"root":{"name":"%s_root","driver_opts":{"device":"/","o":"bind","type":"none"}}}}`,
		filepath.Join(dir, "data"), target.Request.ProjectName, target.Request.ProjectName))
	ctx := context.Background()
	for _, c := range []struct {
		bind            bool
		source, logical string
		want            bool
	}{
		{true, "/etc", "", false},
		{true, filepath.Join(dir, "data"), "", true},
		{false, target.Request.ProjectName + "_open", "open", true},
		{false, target.Request.ProjectName + "_root", "root", false},
	} {
		got, err := svc.VolumeAllowed(ctx, target.Compose.ID, target.Request, c.bind, c.source, c.logical, false)
		if err != nil || got != c.want {
			t.Errorf("%s: allowed = %v, %v, want %v", c.source, got, err, c.want)
		}
	}
	// An approver opens it once the current config is approved.
	result, _ := svc.EvaluatePolicy(ctx, target)
	if got, _ := svc.VolumeAllowed(ctx, target.Compose.ID, target.Request, true, "/etc", "", true); got {
		t.Fatal("an approver opened /etc before approving")
	}
	if err := svc.Approve(ctx, target.Compose.ID, result.Hash, 1); err != nil {
		t.Fatal(err)
	}
	if got, _ := svc.VolumeAllowed(ctx, target.Compose.ID, target.Request, true, "/etc", "", true); !got {
		t.Fatal("an approver could not open /etc after approving")
	}
}

// The check reads the paths that deploy: another Deployment's Source copy
// is the panel's own files, and only this Deployment's own copy passes.
func TestPolicyChecksTheDeployingCopy(t *testing.T) {
	svc, runner, target, _ := newDeployService(t, "services: {web: {image: nginx}}\n")
	dir := ComposeDir(target.Request)
	runner.onConfig = func(req RunRequest) {
		runner.config = policyConfig(filepath.Join(dir, ".deployment-sources", "source-a", "src", "conf"), req.EnvFilePath)
	}
	result, err := svc.EvaluatePolicy(context.Background(), target)
	if err != nil || len(result.Violations) == 0 {
		t.Fatalf("a copy that is not this Deployment's passed: %+v %v", result, err)
	}
}

// A new Source (another repository, branch or zip upload) needs a new
// approval: its settings are part of the hash.
func TestPolicyHashCoversTheSource(t *testing.T) {
	svc, runner, target, db := newDeployService(t, "services: {web: {image: nginx}}\n")
	runner.config = []byte(`{"name":"x","services":{"web":{"image":"nginx"}}}`)
	ctx := context.Background()
	hashOf := func() string {
		result, err := svc.EvaluatePolicy(ctx, target)
		if err != nil {
			t.Fatal(err)
		}
		return result.Hash
	}
	none := hashOf()
	if _, err := db.Exec("INSERT INTO compose_sources (compose_id, kind, repo_url, branch, created_at, updated_at) VALUES (1, 'git', 'git@example.com:a/app.git', 'main', 0, 0)"); err != nil {
		t.Fatal(err)
	}
	first := hashOf()
	if _, err := db.Exec("UPDATE compose_sources SET repo_url = 'git@example.com:evil/app.git'"); err != nil {
		t.Fatal(err)
	}
	if second := hashOf(); first == none || second == first {
		t.Fatalf("hashes none=%s first=%s second=%s", none, first, second)
	}
}

// Compose prints every $ twice, so a link named a$b that leaves the Compose
// directory reads as a$$b, which is not there. Neither a Deployment nor the
// Volume Explorer may take it for a harmless missing path.
func TestPolicyFollowsALinkWithADollarInItsName(t *testing.T) {
	svc, runner, target, _ := newDeployService(t, "services: {web: {image: nginx}}\n")
	dir := ComposeDir(target.Request)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(dir, "a$b")
	if err := os.Symlink("/", link); err != nil {
		t.Fatal(err)
	}
	runner.config = policyConfig(filepath.Join(dir, "a$$b"), filepath.Join(dir, ".env"))
	ctx := context.Background()
	result, err := svc.EvaluatePolicy(ctx, target)
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Violations) != 1 || result.Violations[0].Bind != link || result.Passes() {
		t.Fatalf("result = %+v, want one violation about %s", result, link)
	}
	if allowed, err := svc.VolumeAllowed(ctx, target.Compose.ID, target.Request, true, link, "", false); err != nil || allowed {
		t.Fatalf("VolumeAllowed = %v, %v", allowed, err)
	}
	// Approvals given before the check read real paths stay valid: the hash
	// is still over what Compose prints.
	printed, err := svc.policyHash(ctx, target.Compose.ID, runner.config)
	if err != nil || result.Hash != printed {
		t.Fatalf("hash = %s, %v, want %s", result.Hash, err, printed)
	}
}

// A secret value never reaches a violation message or an evaluation error,
// even when an Editor puts it in a path.
func TestPolicyRedactsSecretValues(t *testing.T) {
	svc, runner, target, db := newDeployService(t, "services: {web: {image: nginx, volumes: ['${TOKEN}:/x']}}\n")
	if _, err := db.Exec("INSERT INTO compose_variables (compose_id, key, value, secret) VALUES (1, 'TOKEN', 's3cr3t-value', 1)"); err != nil {
		t.Fatal(err)
	}
	runner.config = []byte(`{"name":"x","services":{"web":{"image":"nginx","volumes":[{"type":"bind","source":"/etc/s3cr3t-value","target":"/x"}]}}}`)
	result, err := svc.EvaluatePolicy(context.Background(), target)
	if err != nil || len(result.Violations) == 0 {
		t.Fatalf("result = %+v, %v", result, err)
	}
	for _, v := range result.Violations {
		if strings.Contains(v.Message, "s3cr3t-value") {
			t.Errorf("message carries the secret: %q", v.Message)
		}
	}
	// Compose prints a $ in the value twice; the message has the value itself.
	if _, err := db.Exec("UPDATE compose_variables SET value = 's3$cr3t' WHERE key = 'TOKEN'"); err != nil {
		t.Fatal(err)
	}
	runner.config = []byte(`{"name":"x","services":{"web":{"image":"nginx","volumes":[{"type":"bind","source":"/etc/s3$$cr3t","target":"/x"}]}}}`)
	result, err = svc.EvaluatePolicy(context.Background(), target)
	if err != nil || len(result.Violations) == 0 {
		t.Fatalf("result = %+v, %v", result, err)
	}
	for _, v := range result.Violations {
		if strings.Contains(v.Message, "cr3t") {
			t.Errorf("message carries the secret: %q", v.Message)
		}
	}
	runner.configErr = fmt.Errorf("invalid mount source /etc/s3$cr3t")
	if _, err := svc.EvaluatePolicy(context.Background(), target); err == nil || strings.Contains(err.Error(), "cr3t") {
		t.Fatalf("error = %v", err)
	}
}

// The Traefik labels the panel writes for a Compose's own Domains pass the
// policy; any other Traefik label does not.
func TestPolicyAllowsOnlyTheComposesOwnDomainLabels(t *testing.T) {
	svc, runner, target, db := newDeployService(t, "services: {web: {image: nginx}}\n")
	if _, err := db.Exec(`INSERT INTO domains (compose_id, host, path, service, port, created_at, updated_at) VALUES (?, 'shop.example.com', '/api', 'web', 80, 0, 0)`, target.Compose.ID); err != nil {
		t.Fatal(err)
	}
	ds, err := svc.domains.ListForCompose(context.Background(), target.Compose.ID)
	if err != nil {
		t.Fatal(err)
	}
	labels := map[string]any{}
	for key, value := range domains.Generated(target.Compose.ID, ds, dockernet.NetworkName, nil)["web"] {
		labels[key] = value
	}
	if len(labels) == 0 {
		t.Fatalf("no generated labels for %d domains", len(ds))
	}
	withLabels := func(labels map[string]any) []byte {
		raw, _ := json.Marshal(map[string]any{"name": "relist-c1", "services": map[string]any{"web": map[string]any{"image": "nginx", "labels": labels}}})
		return raw
	}
	runner.config = withLabels(labels)
	result, err := svc.EvaluatePolicy(context.Background(), target)
	if err != nil || len(result.Violations) != 0 {
		t.Fatalf("result = %+v, err = %v", result, err)
	}
	labels["traefik.http.services.panel.loadbalancer.server.port"] = "80"
	runner.config = withLabels(labels)
	if merged, _ := svc.EvaluatePolicy(context.Background(), target); len(merged.Violations) != 1 {
		t.Fatalf("a label the panel does not write: %+v", merged.Violations)
	}
}
