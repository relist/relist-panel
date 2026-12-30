// Package send talks to the Notification channels: Telegram, Discord and
// generic webhooks (ADR-0056). It knows no database and decides nothing: one
// call is one message, sent once.
package send

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

const (
	timeout       = 10 * time.Second
	maxRetryAfter = time.Hour
	maxError      = 300      // characters
	maxReply      = 64 << 10 // bytes read of an answer
)

// Target is where a message goes and what opens the door: Secret is a
// Telegram bot token, or the whole URL of a Discord or generic webhook.
type Target struct {
	Type                  string // telegram, discord or webhook
	ChatID, TopicID       string
	Secret, SigningSecret string
}

// Notification is one change of one Alert. It has no field for an error's own
// text: that never leaves the panel.
type Notification struct {
	AlertID             int64
	Kind, Change, Stage string
	Title, Text, Where  string
	URL                 string // "" for no link
	Since               time.Time
	EndedAt             *time.Time
}

// Message is one or more Notifications sent together, or a test.
type Message struct {
	Test          bool
	PanelURL      string
	SentAt        time.Time
	Notifications []Notification
}

// Error is why a message did not arrive, without any secret in it. After is
// how long the service asked to wait, 0 when it did not say.
type Error struct {
	Msg   string
	Retry bool
	After time.Duration
}

func (e *Error) Error() string { return e.Msg }

// Client sends messages.
type Client struct {
	// TelegramBase is the Bot API's address, replaced in tests.
	TelegramBase string

	http *http.Client
	now  func() time.Time
}

func New() *Client {
	return &Client{
		TelegramBase: "https://api.telegram.org",
		http: &http.Client{
			Timeout:       timeout,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
		now: time.Now,
	}
}

// Fit is how many of ns, from the first, go in one message to t: at least 1.
func (c *Client) Fit(t Target, ns []Notification) int {
	switch t.Type {
	case "telegram":
		return fitTelegram(ns)
	case "discord":
		return fitDiscord(ns)
	}
	return min(len(ns), maxWebhookNotifications)
}

// Send sends m to t once. It returns nil or an *Error.
func (c *Client) Send(ctx context.Context, t Target, m Message) error {
	switch t.Type {
	case "telegram":
		return c.sendTelegram(ctx, t, m)
	case "discord":
		return c.sendDiscord(ctx, t, m)
	case "webhook":
		return c.sendWebhook(ctx, t, m)
	}
	return &Error{Msg: fmt.Sprintf("unknown channel type %q", t.Type)}
}

// reply is what a service says about a failure, in the shapes Telegram and
// Discord use.
type reply struct {
	Description string `json:"description"` // Telegram
	Parameters  struct {
		RetryAfter float64 `json:"retry_after"`
	} `json:"parameters"`
	Message    string  `json:"message"` // Discord
	RetryAfter float64 `json:"retry_after"`
}

// post sends body to address and turns the answer into nil or an *Error.
// quote takes the service's own words from its answer.
func (c *Client) post(ctx context.Context, t Target, address string, body []byte, headers map[string]string, quote bool) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, address, bytes.NewReader(body))
	if err != nil {
		return &Error{Msg: "the address is not a valid URL"}
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "relist-panel")
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	res, err := c.http.Do(req)
	if err != nil {
		return &Error{Msg: clean(t, networkError(err)), Retry: true}
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, maxReply))
	if res.StatusCode >= 200 && res.StatusCode < 300 {
		return nil
	}
	var said reply
	if quote {
		_ = json.Unmarshal(raw, &said)
	}
	words := said.Description + said.Message
	if words == "" {
		words = http.StatusText(res.StatusCode)
	}
	e := &Error{Msg: clean(t, strings.TrimSpace(fmt.Sprintf("%d %s", res.StatusCode, words)))}
	e.Retry = res.StatusCode == http.StatusTooManyRequests || res.StatusCode >= 500
	if e.Retry {
		after := c.retryAfter(res.Header.Get("Retry-After"))
		for _, seconds := range []float64{said.Parameters.RetryAfter, said.RetryAfter} {
			if seconds > 0 {
				after = max(after, time.Duration(min(seconds, maxRetryAfter.Seconds())*float64(time.Second)))
			}
		}
		e.After = min(after, maxRetryAfter)
	}
	return e
}

func (c *Client) retryAfter(header string) time.Duration {
	if n, err := strconv.Atoi(header); err == nil {
		return time.Duration(min(max(n, 0), int(maxRetryAfter/time.Second))) * time.Second
	}
	if at, err := http.ParseTime(header); err == nil {
		return max(at.Sub(c.now()), 0)
	}
	return 0
}

// networkError is err without the request's URL, which Go quotes and which is
// or holds the credential.
func networkError(err error) string {
	if errors.Is(err, context.DeadlineExceeded) || os.IsTimeout(err) {
		return "no answer in time"
	}
	var wrapped *url.Error
	if errors.As(err, &wrapped) {
		err = wrapped.Err
	}
	var op *net.OpError
	if errors.As(err, &op) && op.Op == "dial" {
		return "could not connect: " + op.Err.Error()
	}
	return err.Error()
}

// clean takes every form of t's secrets out of msg and cuts it.
func clean(t Target, msg string) string {
	for _, secret := range secretForms(t) {
		msg = strings.ReplaceAll(msg, secret, "***")
	}
	return cutRunes(strings.Join(strings.Fields(msg), " "), maxError)
}

// secretForms is each way t's credentials may appear in an error, the longest
// first so that no part of one is left behind.
func secretForms(t Target) []string {
	var forms []string
	add := func(s string) {
		if len(s) > 3 {
			forms = append(forms, s, url.PathEscape(s), url.QueryEscape(s))
		}
	}
	add(t.Secret)
	add(t.SigningSecret)
	if u, err := url.Parse(t.Secret); err == nil && u.Host != "" {
		add(u.String())
		add(u.Path)
		add(u.EscapedPath())
		add(u.RawQuery)
		add(u.User.String())
		for _, part := range strings.Split(u.Path, "/") {
			if len(part) >= 8 {
				add(part)
			}
		}
		for _, values := range u.Query() {
			for _, v := range values {
				add(v)
			}
		}
	}
	slices.SortFunc(forms, func(a, b string) int { return len(b) - len(a) })
	return forms
}

func cutRunes(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n-1]) + "…"
	}
	return s
}

var (
	botToken = regexp.MustCompile(`^[0-9]+:[A-Za-z0-9_-]+$`)
	chatID   = regexp.MustCompile(`^(-?[0-9]+|@[A-Za-z0-9_]+)$`)
	topicID  = regexp.MustCompile(`^([1-9][0-9]*)?$`)
)

var discordHosts = []string{
	"discord.com", "ptb.discord.com", "canary.discord.com",
	"discordapp.com", "ptb.discordapp.com", "canary.discordapp.com",
}

// CheckTarget names the form field of t that is wrong and says why, or answers
// "", "". What it says never repeats a secret.
func CheckTarget(t Target) (field, msg string) {
	if t.Type == "telegram" {
		switch {
		case !botToken.MatchString(t.Secret):
			return "botToken", "a bot token looks like 123456789:AAExampleToken"
		case !chatID.MatchString(t.ChatID):
			return "chatId", "a chat ID is a number like -1001234567890, or @channelname"
		case !topicID.MatchString(t.TopicID):
			return "topicId", "a topic ID is a number"
		}
		return "", ""
	}
	u, err := url.Parse(t.Secret)
	if t.Type == "discord" {
		if err != nil || u.Scheme != "https" || u.User != nil || !slices.Contains(discordHosts, strings.ToLower(u.Host)) ||
			!strings.HasPrefix(u.Path, "/api/webhooks/") {
			return "url", "a Discord webhook URL starts with https://discord.com/api/webhooks/"
		}
		return "", ""
	}
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" {
		return "url", "enter a URL that starts with https:// or http://"
	}
	return "", ""
}
