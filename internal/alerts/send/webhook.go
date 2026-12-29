package send

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"strconv"
	"time"
)

const maxWebhookNotifications = 100

// The webhook's body is a contract: a change that breaks a reader raises
// version.
type webhookBody struct {
	Version       int                   `json:"version"`
	Test          bool                  `json:"test"`
	SentAt        time.Time             `json:"sentAt"`
	PanelURL      string                `json:"panelUrl"`
	Notifications []webhookNotification `json:"notifications"`
}

type webhookNotification struct {
	AlertID int64      `json:"alertId"`
	Kind    string     `json:"kind"`
	Change  string     `json:"change"`
	Stage   string     `json:"stage"`
	Title   string     `json:"title"`
	Text    string     `json:"text"`
	Where   string     `json:"where"`
	URL     string     `json:"url"`
	Since   time.Time  `json:"since"`
	EndedAt *time.Time `json:"endedAt"`
}

func (c *Client) sendWebhook(ctx context.Context, t Target, m Message) error {
	body := webhookBody{
		Version: 1, Test: m.Test, SentAt: m.SentAt.UTC().Truncate(time.Second), PanelURL: m.PanelURL,
		Notifications: make([]webhookNotification, len(m.Notifications)),
	}
	for i, n := range m.Notifications {
		body.Notifications[i] = webhookNotification{
			AlertID: n.AlertID, Kind: n.Kind, Change: n.Change, Stage: n.Stage, Title: n.Title, Text: n.Text,
			Where: n.Where, URL: n.URL, Since: n.Since.UTC(), EndedAt: n.EndedAt,
		}
	}
	raw, err := json.Marshal(body)
	if err != nil {
		return &Error{Msg: "could not write the message"}
	}
	headers := map[string]string{}
	if t.SigningSecret != "" {
		stamp := strconv.FormatInt(m.SentAt.Unix(), 10)
		mac := hmac.New(sha256.New, []byte(t.SigningSecret))
		mac.Write([]byte(stamp + "."))
		mac.Write(raw)
		headers["X-Relist-Timestamp"] = stamp
		headers["X-Relist-Signature"] = "sha256=" + hex.EncodeToString(mac.Sum(nil))
	}
	return c.post(ctx, t, t.Secret, raw, headers, false)
}
