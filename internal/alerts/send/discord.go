package send

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"strings"
	"time"
)

const (
	maxEmbeds           = 10
	maxEmbedUnits       = 6000 // titles and descriptions of all embeds together
	maxEmbedTitle       = 256
	maxEmbedDescription = 4096
)

type embed struct {
	Title       string `json:"title"`
	Description string `json:"description"`
	Color       int    `json:"color"`
}

var embedColors = [...]int{toneProblem: 0xFF4D4F, toneWarning: 0xFAAD14, toneOver: 0x52C41A, toneNews: 0x1677FF}

var markdown = strings.NewReplacer(
	`\`, `\\`, `*`, `\*`, `_`, `\_`, `~`, `\~`, "`", "\\`", `|`, `\|`,
	`<`, `\<`, `>`, `\>`, `#`, `\#`, `[`, `\[`, `]`, `\]`,
)

// discordEmbed puts the link in the description, not in the embed's url:
// Discord merges embeds that share one. The time is Discord's own form, so
// each reader sees their time zone.
func discordEmbed(n Notification) embed {
	when := func(at time.Time) string { return fmt.Sprintf("<t:%d:f>", at.Unix()) }
	return embed{
		Title:       cutUnits(n.tone().mark()+" "+markdown.Replace(n.Title), maxEmbedTitle),
		Description: cutUnits(strings.Join(n.lines(when, markdown.Replace), "\n"), maxEmbedDescription),
		Color:       embedColors[n.tone()],
	}
}

func fitDiscord(ns []Notification) int {
	total := 0
	for i, n := range ns {
		e := discordEmbed(n)
		if total += units(e.Title) + units(e.Description); i == maxEmbeds || total > maxEmbedUnits {
			return max(i, 1)
		}
	}
	return len(ns)
}

// sendDiscord asks for wait=true: without it Discord does not report a message
// it dropped.
func (c *Client) sendDiscord(ctx context.Context, t Target, m Message) error {
	u, err := url.Parse(t.Secret)
	if err != nil {
		return &Error{Msg: "the address is not a valid URL"}
	}
	q := u.Query()
	q.Set("wait", "true")
	u.RawQuery = q.Encode()
	embeds := make([]embed, len(m.Notifications))
	for i, n := range m.Notifications {
		embeds[i] = discordEmbed(n)
	}
	if m.Test {
		embeds = []embed{{Title: testTitle, Description: testText, Color: embedColors[toneNews]}}
	}
	raw, err := json.Marshal(map[string]any{
		"embeds":           embeds,
		"allowed_mentions": map[string][]string{"parse": {}},
	})
	if err != nil {
		return &Error{Msg: "could not write the message"}
	}
	return c.post(ctx, t, u.String(), raw, nil, true)
}
