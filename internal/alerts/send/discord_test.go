package send

import (
	"context"
	"reflect"
	"strings"
	"testing"
)

func embedsOf(t *testing.T, q request) []map[string]any {
	t.Helper()
	list, _ := q.Body["embeds"].([]any)
	out := []map[string]any{}
	for _, e := range list {
		out = append(out, e.(map[string]any))
	}
	return out
}

func TestDiscordRequest(t *testing.T) {
	srv, got := channel(t, status(200, `{}`))
	if err := newClient("").Send(context.Background(), Target{Type: "discord", Secret: srv.URL + "/api/webhooks/1/abc"}, message(down(), back())); err != nil {
		t.Fatal(err)
	}
	q := (*got)[0]
	if q.Method != "POST" || q.Path != "/api/webhooks/1/abc" || q.Query.Get("wait") != "true" {
		t.Fatalf("request = %s %s %v", q.Method, q.Path, q.Query)
	}
	if want := map[string]any{"parse": []any{}}; !reflect.DeepEqual(q.Body["allowed_mentions"], want) {
		t.Errorf("allowed_mentions = %v", q.Body["allowed_mentions"])
	}
	want := []map[string]any{
		{"title": "🔴 Service down: web", "color": float64(0xFF4D4F),
			"description": "my-saas / production / shop\nStopped with exit code 137 (out of memory)\nSince <t:1798639320:f>\nhttps://panel.example.com/projects/1/env/2/compose/3/monitor"},
		{"title": "🟢 Service back: web", "color": float64(0x52C41A), "description": "my-saas / production / shop\nDown for 12 minutes"},
	}
	if embeds := embedsOf(t, q); !reflect.DeepEqual(embeds, want) {
		t.Errorf("embeds = %v\nwant %v", embeds, want)
	}
}

func TestDiscordKeepsThreadID(t *testing.T) {
	srv, got := channel(t, nil)
	if err := newClient("").Send(context.Background(), Target{Type: "discord", Secret: srv.URL + "/api/webhooks/1/abc?thread_id=123"}, Message{Test: true}); err != nil {
		t.Fatal(err)
	}
	if q := (*got)[0].Query; q.Get("thread_id") != "123" || q.Get("wait") != "true" {
		t.Fatalf("query = %v", q)
	}
	if e := embedsOf(t, (*got)[0]); len(e) != 1 || e[0]["title"] != "Test message from Relist Panel" || e[0]["description"] != "Alerts will arrive here." {
		t.Fatalf("test embed = %v", e)
	}
}

func TestDiscordEscapesMarkdown(t *testing.T) {
	n := down()
	n.Title, n.Where, n.Text = "Service down: a_b*c`", "[x](http://evil) / ~~y~~ / ||z||", "<@&1> # > @everyone \\"
	srv, got := channel(t, nil)
	if err := newClient("").Send(context.Background(), Target{Type: "discord", Secret: srv.URL}, message(n)); err != nil {
		t.Fatal(err)
	}
	e := embedsOf(t, (*got)[0])[0]
	if e["title"] != "🔴 Service down: a\\_b\\*c\\`" {
		t.Errorf("title = %s", e["title"])
	}
	want := `\[x\](http://evil) / \~\~y\~\~ / \|\|z\|\|` + "\n" + `\<@&1\> \# \> @everyone \\`
	if d := e["description"].(string); !strings.HasPrefix(d, want+"\nSince <t:") {
		t.Errorf("description = %s\nwant %s", d, want)
	}
}
