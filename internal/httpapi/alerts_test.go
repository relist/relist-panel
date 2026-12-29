package httpapi_test

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"relist-panel/internal/alerts"
	"relist-panel/internal/httpapi"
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
