package httpapi_test

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"relist-panel/internal/alerts"
	"relist-panel/internal/databases"
	"relist-panel/internal/httpapi"
	"relist-panel/internal/vulnscan"
)

func TestAlertRoutesAreAdminOnly(t *testing.T) {
	server := newTestServer(t)
	setupAndLogin(t, server)
	signInAsUser(t, server, 2, "member@example.com", false)
	for _, route := range []struct{ method, path string }{
		{http.MethodGet, "/api/alerts"},
		{http.MethodGet, "/api/alerts/summary"},
		{http.MethodGet, "/api/notification-channels"},
		{http.MethodPost, "/api/notification-channels"},
		{http.MethodPut, "/api/notification-channels/1"},
		{http.MethodPut, "/api/notification-channels/1/kinds"},
		{http.MethodDelete, "/api/notification-channels/1"},
		{http.MethodPost, "/api/notification-channels/1/test"},
	} {
		response := server.request(t, route.method, route.path, map[string]any{})
		response.Body.Close()
		if response.StatusCode != http.StatusForbidden {
			t.Errorf("%s %s as a member = %d, want 403", route.method, route.path, response.StatusCode)
		}
	}
}

// receiver is a webhook that keeps every body it gets.
func receiver(t *testing.T) (url string, bodies <-chan string) {
	t.Helper()
	got := make(chan string, 20)
	srv := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		got <- string(raw)
	}))
	t.Cleanup(srv.Close)
	return srv.URL + "/SECRETpath", got
}

func TestNotificationChannelAuditHasNoSecret(t *testing.T) {
	server := newTestServer(t)
	setupAndLogin(t, server)
	url, _ := receiver(t)
	input := map[string]any{"name": "Ops", "type": "webhook", "webhook": map[string]any{"url": url, "signed": true, "signingSecret": "SECRETsign"}}
	path := "/api/notification-channels"
	for _, call := range []struct {
		method, path string
		body         any
		want         int
	}{
		{http.MethodPost, path, input, 201},
		{http.MethodPut, path + "/1", input, 200},
		{http.MethodPut, path + "/1/kinds", map[string]any{"kind": "disk_high", "on": false}, 200},
		{http.MethodPost, path + "/1/test", nil, 200},
		{http.MethodPost, path, input, 409},
		{http.MethodDelete, path + "/1", nil, 204},
	} {
		response := server.request(t, call.method, call.path, call.body)
		raw, _ := io.ReadAll(response.Body)
		if response.StatusCode != call.want {
			t.Fatalf("%s %s = %d %s, want %d", call.method, call.path, response.StatusCode, raw, call.want)
		}
	}
	var actions []string
	for _, row := range auditRows(t, server) {
		if !strings.HasPrefix(row.Action, "notification_channel.") || row.Outcome != "ok" {
			continue
		}
		actions = append(actions, strings.TrimPrefix(row.Action, "notification_channel."))
		if row.Target != "Ops" {
			t.Errorf("%s: target = %q, want the channel's name", row.Action, row.Target)
		}
		if row.Action == "notification_channel.kinds" && fmt.Sprint(row.Detail) != "map[kind:disk_high on:false]" {
			t.Errorf("kinds detail = %v", row.Detail)
		}
	}
	if got := strings.Join(actions, " "); got != "create update kinds test delete" {
		t.Errorf("audited actions = %s", got)
	}
	var held int
	if err := server.db.QueryRow(`SELECT COUNT(*) FROM audit_events WHERE target || COALESCE(detail, '') LIKE '%SECRET%'`).Scan(&held); err != nil || held != 0 {
		t.Errorf("%d audit events hold a secret (%v)", held, err)
	}
}

// What was queued when the panel stopped goes out when it starts, with links
// to this panel.
func TestQueuedNotificationsAreSentAtStart(t *testing.T) {
	server := newTestServer(t)
	server.stopWorker()
	url, bodies := receiver(t)
	store := alerts.NewStore(server.db)
	if _, err := store.CreateChannel(t.Context(), alerts.Channel{Name: "Ops", Type: alerts.TypeWebhook, Secret: url}, time.Now()); err != nil {
		t.Fatal(err)
	}
	if err := store.InTx(t.Context(), func(tx *sql.Tx) error {
		_, err := store.Raise(t.Context(), tx, alerts.DatabaseDown(3, "main", "x", time.Now()), time.Now())
		return err
	}); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	_, wait := httpapi.NewHandler(ctx, httpapi.Deps{DB: server.db, Runner: server.runner, DataDir: server.dataDir,
		PanelDomain: "panel.example.com", HTTPSPort: "8443"})
	t.Cleanup(func() { cancel(); wait() })
	select {
	case raw := <-bodies:
		var body struct {
			PanelURL      string `json:"panelUrl"`
			Notifications []struct{ Title, URL string }
		}
		if err := json.Unmarshal([]byte(raw), &body); err != nil || len(body.Notifications) != 1 {
			t.Fatalf("body = %s, %v", raw, err)
		}
		if n := body.Notifications[0]; body.PanelURL != "https://panel.example.com:8443" || n.Title != "Database down: main" || n.URL != body.PanelURL+"/databases/3" {
			t.Errorf("body = %s", raw)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("nothing was sent")
	}
}

// alertRow is what the panel recorded, without its times.
type alertRow struct{ Kind, Subject, Title, Place, Text, Detail, Path string }

// waitAlerts waits until the panel recorded n Alerts and answers them.
func waitAlerts(t *testing.T, db *sql.DB, n int) []alertRow {
	t.Helper()
	var out []alertRow
	for deadline := time.Now().Add(10 * time.Second); ; time.Sleep(5 * time.Millisecond) {
		rows, err := db.Query(`SELECT kind, subject, title, place, text, detail, path FROM alerts ORDER BY id`)
		if err != nil {
			t.Fatal(err)
		}
		out = nil
		for rows.Next() {
			var a alertRow
			if err := rows.Scan(&a.Kind, &a.Subject, &a.Title, &a.Place, &a.Text, &a.Detail, &a.Path); err != nil {
				t.Fatal(err)
			}
			out = append(out, a)
		}
		rows.Close()
		if len(out) >= n {
			return out
		}
		if time.Now().After(deadline) {
			t.Fatalf("%d Alerts, want %d: %+v", len(out), n, out)
		}
	}
}

func TestFailedDeploymentRaisesAnAlert(t *testing.T) {
	server := newDeploymentsServer(t)
	f := newDeploymentsFixture(t, server, "My SaaS", "shop", plainYAML)
	server.runner.setUpErr(errors.New("password=hunter2 refused"))
	f.post(t, map[string]any{"mode": "deploy"})
	server.waitDeployment(t, f.path(), 1)
	got := waitAlerts(t, server.db, 1)
	want := alertRow{Kind: "deployment_failed", Subject: fmt.Sprintf("compose:%d", f.compose.ID), Title: "Deployment failed: shop #1",
		Place: "My SaaS / production / shop", Text: "Failed at step deploy", Detail: "deploy failed: password=hunter2 refused",
		Path: fmt.Sprintf("/projects/%d/env/%d/compose/%d/deployments", f.project.ID, f.env.ID, f.compose.ID)}
	if len(got) != 1 || got[0] != want {
		t.Errorf("alerts = %+v\nwant %+v", got, want)
	}
}

func TestInterruptedScheduledBackupRaisesAnAlert(t *testing.T) {
	server := newTestServer(t)
	server.stopWorker()
	if _, err := server.db.Exec(`
INSERT INTO databases (id, name, slug, engine, version, password, created_at, updated_at) VALUES (4, 'Shop', 'shop', 'postgres', '18', 'x', 1, 1);
INSERT INTO database_backups (database_id, trigger, scope, logical_name, status, started_at) VALUES (4, 'scheduled', 'database', 'app', 'running', 1);`); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	// The host is not reached before the report; what comes later and needs
	// one panics, and the recovery contains it.
	_, wait := httpapi.NewHandler(ctx, httpapi.Deps{DB: server.db, Runner: server.runner, DataDir: server.dataDir,
		DatabaseHost: struct{ databases.Host }{}})
	t.Cleanup(func() { cancel(); wait() })
	got := waitAlerts(t, server.db, 1)
	want := alertRow{Kind: "backup_failed", Subject: "database:4", Title: "Scheduled backup failed: Shop",
		Text: "The panel stopped during the run", Path: "/databases/4?tab=backups"}
	if len(got) != 1 || got[0] != want {
		t.Errorf("alerts = %+v\nwant %+v", got, want)
	}
}

func TestNewCriticalCVEsRaiseAnAlert(t *testing.T) {
	server := newTestServer(t)
	server.stopWorker()
	for _, id := range []string{"sha256:a", "sha256:b"} {
		if err := vulnscan.NewStore(server.db).RecordScan(t.Context(), id, "web:"+id[len(id)-1:], vulnscan.Report{Findings: []vulnscan.Finding{
			{VulnID: "CVE-1", PkgName: "p", Severity: vulnscan.SeverityCritical}}}, "db1", time.Now()); err != nil {
			t.Fatal(err)
		}
	}
	ctx, cancel := context.WithCancel(context.Background())
	_, wait := httpapi.NewHandler(ctx, httpapi.Deps{DB: server.db, Runner: server.runner, DataDir: server.dataDir,
		VulnScanner: nopScanner{}, VulnInUse: noImages{}})
	t.Cleanup(func() { cancel(); wait() })
	got := waitAlerts(t, server.db, 1)
	want := alertRow{Kind: "critical_vulnerability", Subject: "vulnerabilities", Title: "1 new Critical CVE", Text: "CVE-1, in web:a, web:b", Path: "/vulnerabilities"}
	if len(got) != 1 || got[0] != want {
		t.Errorf("alerts = %+v\nwant %+v", got, want)
	}
}
