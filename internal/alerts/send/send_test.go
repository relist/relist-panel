package send

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

var (
	t0     = time.Date(2026, 12, 30, 14, 2, 0, 0, time.UTC)
	sentAt = time.Date(2026, 12, 30, 14, 4, 10, 0, time.UTC)
	ended  = t0.Add(12 * time.Minute)
)

func down() Notification {
	return Notification{AlertID: 81, Kind: "service_down", Change: "opened", Title: "Service down: web",
		Text: "Stopped with exit code 137 (out of memory)", Where: "my-saas / production / shop",
		URL: "https://panel.example.com/projects/1/env/2/compose/3/monitor", Since: t0}
}

func back() Notification {
	n := down()
	n.Change, n.Title, n.Text, n.EndedAt = "ended", "Service back: web", "Down for 12 minutes", &ended
	return n
}

// request is what a channel received.
type request struct {
	Method, Path string
	Query        url.Values
	Header       http.Header
	Raw          []byte
	Body         map[string]any
}

// channel is a test server that answers with answer and records what it got.
func channel(t *testing.T, answer http.HandlerFunc) (*httptest.Server, *[]request) {
	t.Helper()
	got := &[]request{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		q := request{Method: r.Method, Path: r.URL.Path, Query: r.URL.Query(), Header: r.Header, Raw: raw}
		if err := json.Unmarshal(raw, &q.Body); err != nil {
			t.Errorf("body %q: %v", raw, err)
		}
		*got = append(*got, q)
		if answer != nil {
			answer(w, r)
		}
	}))
	t.Cleanup(srv.Close)
	return srv, got
}

func newClient(telegramBase string) *Client {
	c := New()
	if telegramBase != "" {
		c.TelegramBase = telegramBase
	}
	c.now = func() time.Time { return sentAt }
	return c
}

func message(ns ...Notification) Message {
	return Message{PanelURL: "https://panel.example.com", SentAt: sentAt, Notifications: ns}
}

func status(code int, body string, headers ...string) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		for i := 0; i < len(headers); i += 2 {
			w.Header().Set(headers[i], headers[i+1])
		}
		w.WriteHeader(code)
		_, _ = io.WriteString(w, body)
	}
}

func sendError(t *testing.T, err error) *Error {
	t.Helper()
	var e *Error
	if !errors.As(err, &e) {
		t.Fatalf("err = %#v, want *Error", err)
	}
	return e
}

func TestStatusesDecideRetry(t *testing.T) {
	for code, want := range map[int]string{200: "ok", 204: "ok", 429: "retry", 500: "retry", 503: "retry",
		301: "stop", 302: "stop", 400: "stop", 401: "stop", 404: "stop"} {
		followed := false
		elsewhere := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { followed = true }))
		srv, _ := channel(t, status(code, "", "Location", elsewhere.URL))
		err := newClient("").Send(context.Background(), Target{Type: "webhook", Secret: srv.URL}, message(down()))
		elsewhere.Close()
		got := "ok"
		if err != nil {
			got = "stop"
			if sendError(t, err).Retry {
				got = "retry"
			}
		}
		if got != want || followed {
			t.Errorf("%d: %s, want %s (followed: %v, err %v)", code, got, want, followed, err)
		}
	}
	srv := httptest.NewServer(nil)
	srv.Close()
	if e := sendError(t, newClient("").Send(context.Background(), Target{Type: "webhook", Secret: srv.URL}, message(down()))); !e.Retry {
		t.Errorf("a refused connection is not retried: %+v", e)
	}
}

func TestRetryAfter(t *testing.T) {
	date := sentAt.Add(5 * time.Minute).Format(http.TimeFormat)
	for _, c := range []struct {
		name, typ, body string
		headers         []string
		want            time.Duration
	}{
		{"seconds", "webhook", "", []string{"Retry-After", "90"}, 90 * time.Second},
		{"date", "webhook", "", []string{"Retry-After", date}, 5 * time.Minute},
		{"nonsense", "webhook", "", []string{"Retry-After", "soon"}, 0},
		{"negative", "webhook", "", []string{"Retry-After", "-5"}, 0},
		{"telegram", "telegram", `{"ok":false,"description":"Too Many Requests: retry after 35","parameters":{"retry_after":35}}`, nil, 35 * time.Second},
		{"discord", "discord", `{"message":"You are being rate limited.","retry_after":1.5}`, nil, 1500 * time.Millisecond},
		{"capped", "webhook", "", []string{"Retry-After", "7200"}, time.Hour},
	} {
		srv, _ := channel(t, status(429, c.body, c.headers...))
		target := Target{Type: c.typ, Secret: srv.URL}
		if c.typ == "telegram" {
			target.Secret = "1:abc"
		}
		e := sendError(t, newClient(srv.URL).Send(context.Background(), target, message(down())))
		if !e.Retry || e.After != c.want {
			t.Errorf("%s: %+v, want a retry after %s", c.name, e, c.want)
		}
	}
}

func TestErrorTexts(t *testing.T) {
	for _, c := range []struct {
		name, typ string
		code      int
		body      string
		want      string
	}{
		{"telegram", "telegram", 401, `{"ok":false,"error_code":401,"description":"Unauthorized"}`, "401 Unauthorized"},
		{"telegram chat", "telegram", 400, `{"ok":false,"description":"Bad Request: chat not found"}`, "400 Bad Request: chat not found"},
		{"discord", "discord", 404, `{"message":"Unknown Webhook","code":10015}`, "404 Unknown Webhook"},
		{"webhook never quotes the body", "webhook", 500, `{"message":"db password hunter2"}`, "500 Internal Server Error"},
		{"no json", "discord", 502, `<html>`, "502 Bad Gateway"},
		{"long", "telegram", 400, `{"description":"` + strings.Repeat("ก", 400) + `"}`, "400 " + strings.Repeat("ก", 295) + "…"},
	} {
		srv, _ := channel(t, status(c.code, c.body))
		target := Target{Type: c.typ, Secret: srv.URL}
		if c.typ == "telegram" {
			target.Secret = "1:abc"
		}
		if e := sendError(t, newClient(srv.URL).Send(context.Background(), target, message(down()))); e.Msg != c.want {
			t.Errorf("%s: %q, want %q", c.name, e.Msg, c.want)
		}
	}
}

// Go's own errors quote the request URL, and a service may echo it. Neither
// may carry the credential further.
func TestErrorsHoldNoSecret(t *testing.T) {
	const token, path = "123456:SECRETtoken_-x", "/api/webhooks/99/SECRETtoken"
	echo := func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(400)
		text, _ := json.Marshal(fmt.Sprintf("no such thing: %s%s and http://%s%s", token, r.URL.RequestURI(), r.Host, r.URL.Path))
		fmt.Fprintf(w, `{"description":%s,"message":%s}`, text, text)
	}
	badLocation := func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Location", "http://%zz"+r.URL.Path)
		w.WriteHeader(302)
	}
	echoing := httptest.NewServer(http.HandlerFunc(echo))
	defer echoing.Close()
	redirecting := httptest.NewServer(http.HandlerFunc(badLocation))
	defer redirecting.Close()
	untrusted := httptest.NewUnstartedServer(http.HandlerFunc(echo))
	untrusted.Config.ErrorLog = log.New(io.Discard, "", 0)
	untrusted.StartTLS()
	defer untrusted.Close()
	refused := httptest.NewServer(nil)
	refused.Close()
	for name, base := range map[string]string{"echo": echoing.URL, "location": redirecting.URL, "tls": untrusted.URL, "refused": refused.URL, "bad host": "http://no.such.host.invalid"} {
		for _, target := range []Target{
			{Type: "telegram", ChatID: "1", Secret: token},
			{Type: "discord", Secret: base + path},
			{Type: "webhook", Secret: base + path + "?key=SECRETkey", SigningSecret: "SECRETsign"},
		} {
			err := newClient(base).Send(context.Background(), target, message(down()))
			if err == nil {
				t.Errorf("%s, %s: no error", name, target.Type)
			} else if strings.Contains(err.Error(), "SECRET") {
				t.Errorf("%s, %s: the error holds the secret: %v", name, target.Type, err)
			}
		}
	}
}

func TestSendGivesUpWithItsContext(t *testing.T) {
	release := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		select {
		case <-release:
		case <-r.Context().Done():
		}
	}))
	defer srv.Close()
	defer close(release)
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	if e := sendError(t, newClient("").Send(ctx, Target{Type: "webhook", Secret: srv.URL}, message(down()))); !e.Retry || e.Msg != "no answer in time" {
		t.Fatalf("err = %+v", e)
	}
	if got := New().http.Timeout; got != 10*time.Second {
		t.Fatalf("timeout = %s, want 10s", got)
	}
}

func TestFitCountsUTF16Units(t *testing.T) {
	many := func(n int, edit func(*Notification)) []Notification {
		out := make([]Notification, n)
		for i := range out {
			out[i] = down()
			if edit != nil {
				edit(&out[i])
			}
		}
		return out
	}
	c := New()
	telegram, discord := Target{Type: "telegram"}, Target{Type: "discord"}
	// 1000 emoji are 1000 runes, 4000 bytes and 2000 units: two such fit.
	emoji := many(3, func(n *Notification) { n.Text, n.Where, n.URL, n.Title = strings.Repeat("🔥", 1000), "", "", "t" })
	if got := c.Fit(telegram, emoji); got != 2 {
		t.Errorf("telegram, emoji: %d, want 2", got)
	}
	// 1000 Thai letters are 3000 bytes and 1000 units.
	thai := many(5, func(n *Notification) { n.Text, n.Where, n.URL, n.Title = strings.Repeat("ก", 1000), "", "", "t" })
	if got := c.Fit(telegram, thai); got != 3 {
		t.Errorf("telegram, Thai: %d, want 3", got)
	}
	if got := c.Fit(discord, thai); got != 5 {
		t.Errorf("discord, Thai: %d, want 5", got)
	}
	six := many(8, func(n *Notification) { n.Text = strings.Repeat("x", 1000) })
	if got := c.Fit(discord, six); got != 5 {
		t.Errorf("discord, 6000 units: %d, want 5", got)
	}
	if got := c.Fit(discord, many(12, nil)); got != 10 {
		t.Errorf("discord, embeds: %d, want 10", got)
	}
	if got := c.Fit(Target{Type: "webhook"}, many(150, nil)); got != 100 {
		t.Errorf("webhook: %d, want 100", got)
	}
	// One that alone is too long still goes, cut.
	huge := many(2, func(n *Notification) { n.Text = strings.Repeat("ก", 9000) })
	if got := c.Fit(telegram, huge); got != 1 {
		t.Errorf("telegram, one huge: %d, want 1", got)
	}
	srv, got := channel(t, nil)
	if err := newClient(srv.URL).Send(context.Background(), Target{Type: "telegram", ChatID: "1", Secret: "1:a"}, message(huge[:1]...)); err != nil {
		t.Fatal(err)
	}
	if n := units((*got)[0].Body["text"].(string)); n > 4096 {
		t.Errorf("sent %d units, more than Telegram takes", n)
	}
}

func TestCheckTarget(t *testing.T) {
	for _, c := range []struct {
		target Target
		field  string
	}{
		{Target{Type: "telegram", Secret: "123456:ABC-def_1", ChatID: "-1001234567890"}, ""},
		{Target{Type: "telegram", Secret: "123456:ABC", ChatID: "@my_channel", TopicID: "12"}, ""},
		{Target{Type: "telegram", Secret: "ABC", ChatID: "1"}, "botToken"},
		{Target{Type: "telegram", Secret: "1:a/../b", ChatID: "1"}, "botToken"},
		{Target{Type: "telegram", Secret: "1:a", ChatID: "my channel"}, "chatId"},
		{Target{Type: "telegram", Secret: "1:a", ChatID: ""}, "chatId"},
		{Target{Type: "telegram", Secret: "1:a", ChatID: "1", TopicID: "0"}, "topicId"},
		{Target{Type: "telegram", Secret: "1:a", ChatID: "1", TopicID: "general"}, "topicId"},
		{Target{Type: "discord", Secret: "https://discord.com/api/webhooks/1/abc"}, ""},
		{Target{Type: "discord", Secret: "https://discordapp.com/api/webhooks/1/abc?thread_id=5"}, ""},
		{Target{Type: "discord", Secret: "https://ptb.discord.com/api/webhooks/1/abc"}, ""},
		{Target{Type: "discord", Secret: "https://canary.discordapp.com/api/webhooks/1/abc"}, ""},
		{Target{Type: "discord", Secret: "http://discord.com/api/webhooks/1/abc"}, "url"},
		{Target{Type: "discord", Secret: "https://discord.com.evil.example/api/webhooks/1/abc"}, "url"},
		{Target{Type: "discord", Secret: "https://discord.com@evil.example/api/webhooks/1/abc"}, "url"},
		{Target{Type: "discord", Secret: "https://discord.com/channels/1/2"}, "url"},
		{Target{Type: "webhook", Secret: "http://hook:8080/x"}, ""},
		{Target{Type: "webhook", Secret: "https://10.0.0.5/x?key=1"}, ""},
		{Target{Type: "webhook", Secret: "ftp://hook/x"}, "url"},
		{Target{Type: "webhook", Secret: "https:///x"}, "url"},
		{Target{Type: "webhook", Secret: ""}, "url"},
		{Target{Type: "webhook", Secret: "https://a b/%zz"}, "url"},
	} {
		field, msg := CheckTarget(c.target)
		if field != c.field || (field == "") != (msg == "") {
			t.Errorf("%+v: field %q, %q, want %q", c.target, field, msg, c.field)
		}
		if strings.Contains(msg, "abc") && c.target.Secret != "" && strings.Contains(msg, c.target.Secret) {
			t.Errorf("the message repeats the secret: %q", msg)
		}
	}
}
