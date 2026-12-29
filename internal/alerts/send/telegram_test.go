package send

import (
	"context"
	"testing"
)

func TestTelegramRequest(t *testing.T) {
	srv, got := channel(t, status(200, `{"ok":true}`))
	c := newClient(srv.URL)
	for _, topic := range []string{"", "7"} {
		if err := c.Send(context.Background(), Target{Type: "telegram", ChatID: "-100123", TopicID: topic, Secret: "123:abc"}, message(down())); err != nil {
			t.Fatal(err)
		}
	}
	q := (*got)[0]
	if q.Method != "POST" || q.Path != "/bot123:abc/sendMessage" || q.Header.Get("Content-Type") != "application/json" {
		t.Fatalf("request = %s %s %v", q.Method, q.Path, q.Header)
	}
	if q.Body["chat_id"] != "-100123" {
		t.Errorf("chat_id = %v", q.Body["chat_id"])
	}
	if preview, _ := q.Body["link_preview_options"].(map[string]any); preview["is_disabled"] != true {
		t.Errorf("link_preview_options = %v", q.Body["link_preview_options"])
	}
	for _, key := range []string{"parse_mode", "message_thread_id"} {
		if _, ok := q.Body[key]; ok {
			t.Errorf("%s is sent without need", key)
		}
	}
	if (*got)[1].Body["message_thread_id"] != float64(7) {
		t.Errorf("message_thread_id = %v, want 7", (*got)[1].Body["message_thread_id"])
	}
}

func TestTelegramText(t *testing.T) {
	version := Notification{Kind: "panel_update", Change: "opened", Title: "New panel version: 0.10.0", URL: "https://p/panel-update", Since: t0}
	expiring := Notification{Kind: "certificate_expiring", Change: "opened", Stage: "30d", Title: "Certificate expiring: shop", Text: "Expires on 29 Jan 2027", Since: t0}
	expired := expiring
	expired.Change, expired.Stage, expired.Title, expired.Text = "stage", "expired", "Certificate expired: shop", "Expired on 29 Jan 2027"
	for _, c := range []struct {
		name string
		m    Message
		want string
	}{
		{"down and back", message(down(), back()), `🔴 Service down: web
my-saas / production / shop
Stopped with exit code 137 (out of memory)
Since 30 Dec 14:02 UTC
https://panel.example.com/projects/1/env/2/compose/3/monitor

🟢 Service back: web
my-saas / production / shop
Down for 12 minutes`},
		{"one-off", message(version), "🔵 New panel version: 0.10.0\nAt 30 Dec 14:02 UTC\nhttps://p/panel-update"},
		{"certificate", message(expiring, expired), "🟡 Certificate expiring: shop\nExpires on 29 Jan 2027\n\n🔴 Certificate expired: shop\nExpired on 29 Jan 2027"},
		{"cve", message(Notification{Kind: "critical_vulnerability", Change: "opened", Title: "1 new Critical CVE", Text: "CVE-1, in a", Since: t0}),
			"🟡 1 new Critical CVE\nCVE-1, in a\nAt 30 Dec 14:02 UTC"},
		{"test", Message{Test: true}, "Test message from Relist Panel\nAlerts will arrive here."},
	} {
		srv, got := channel(t, nil)
		if err := newClient(srv.URL).Send(context.Background(), Target{Type: "telegram", ChatID: "1", Secret: "1:a"}, c.m); err != nil {
			t.Fatal(err)
		}
		if text := (*got)[0].Body["text"]; text != c.want {
			t.Errorf("%s:\n%s\nwant\n%s", c.name, text, c.want)
		}
	}
}
