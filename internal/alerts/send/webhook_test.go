package send

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"reflect"
	"testing"
)

func TestWebhookBody(t *testing.T) {
	srv, got := channel(t, status(204, ""))
	c := newClient("")
	target := Target{Type: "webhook", Secret: srv.URL + "/hook?key=1"}
	for _, m := range []Message{message(down(), back()), {Test: true, PanelURL: "https://panel.example.com", SentAt: sentAt}} {
		if err := c.Send(context.Background(), target, m); err != nil {
			t.Fatal(err)
		}
	}
	q := (*got)[0]
	if q.Method != "POST" || q.Path != "/hook" || q.Query.Get("key") != "1" || q.Header.Get("Content-Type") != "application/json" {
		t.Fatalf("request = %+v", q)
	}
	for i, want := range []string{`{
  "version": 1, "test": false, "sentAt": "2026-12-30T14:04:10Z", "panelUrl": "https://panel.example.com",
  "notifications": [
    {"alertId": 81, "kind": "service_down", "change": "opened", "stage": "", "title": "Service down: web",
     "text": "Stopped with exit code 137 (out of memory)", "where": "my-saas / production / shop",
     "url": "https://panel.example.com/projects/1/env/2/compose/3/monitor", "since": "2026-12-30T14:02:00Z", "endedAt": null},
    {"alertId": 81, "kind": "service_down", "change": "ended", "stage": "", "title": "Service back: web",
     "text": "Down for 12 minutes", "where": "my-saas / production / shop",
     "url": "https://panel.example.com/projects/1/env/2/compose/3/monitor", "since": "2026-12-30T14:02:00Z", "endedAt": "2026-12-30T14:14:00Z"}
  ]}`,
		`{"version": 1, "test": true, "sentAt": "2026-12-30T14:04:10Z", "panelUrl": "https://panel.example.com", "notifications": []}`} {
		var body map[string]any
		if err := json.Unmarshal([]byte(want), &body); err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual((*got)[i].Body, body) {
			t.Errorf("body %d = %s\nwant %s", i, (*got)[i].Raw, want)
		}
	}
}

func TestWebhookSignature(t *testing.T) {
	srv, got := channel(t, nil)
	for _, secret := range []string{"", "s3cret"} {
		if err := newClient("").Send(context.Background(), Target{Type: "webhook", Secret: srv.URL, SigningSecret: secret}, message(down())); err != nil {
			t.Fatal(err)
		}
	}
	if h := (*got)[0].Header; h.Get("X-Relist-Signature") != "" || h.Get("X-Relist-Timestamp") != "" {
		t.Errorf("unsigned request has signature headers: %v", h)
	}
	q := (*got)[1]
	stamp := q.Header.Get("X-Relist-Timestamp")
	mac := hmac.New(sha256.New, []byte("s3cret"))
	mac.Write([]byte(stamp + "." + string(q.Raw)))
	if want := "sha256=" + hex.EncodeToString(mac.Sum(nil)); stamp != "1798639450" || q.Header.Get("X-Relist-Signature") != want {
		t.Errorf("timestamp %q, signature %q, want %q", stamp, q.Header.Get("X-Relist-Signature"), want)
	}
}
