package send

import (
	"context"
	"encoding/json"
	"strconv"
	"strings"
	"time"
)

const maxTelegramUnits = 4096

func telegramText(n Notification) string {
	when := func(at time.Time) string { return at.UTC().Format("2 Jan 15:04 UTC") }
	plain := func(s string) string { return s }
	return strings.Join(append([]string{n.tone().mark() + " " + n.Title}, n.lines(when, plain)...), "\n")
}

func fitTelegram(ns []Notification) int {
	total := 0
	for i, n := range ns {
		if i > 0 {
			total += 2 // the blank line between two
		}
		if total += units(telegramText(n)); total > maxTelegramUnits {
			return max(i, 1)
		}
	}
	return len(ns)
}

// sendTelegram sends plain text: without parse_mode, no name can be read as
// markup.
func (c *Client) sendTelegram(ctx context.Context, t Target, m Message) error {
	texts := make([]string, len(m.Notifications))
	for i, n := range m.Notifications {
		texts[i] = telegramText(n)
	}
	if m.Test {
		texts = []string{testTitle + "\n" + testText}
	}
	body := map[string]any{
		"chat_id":              t.ChatID,
		"text":                 cutUnits(strings.Join(texts, "\n\n"), maxTelegramUnits),
		"link_preview_options": map[string]bool{"is_disabled": true},
	}
	if topic, err := strconv.ParseInt(t.TopicID, 10, 64); err == nil {
		body["message_thread_id"] = topic
	}
	raw, err := json.Marshal(body)
	if err != nil {
		return &Error{Msg: "could not write the message"}
	}
	return c.post(ctx, t, c.TelegramBase+"/bot"+t.Secret+"/sendMessage", raw, nil, true)
}
