package send

import (
	"strings"
	"time"
	"unicode/utf16"
)

const (
	testTitle = "Test message from Relist Panel"
	testText  = "Alerts will arrive here."
)

type tone int

const (
	toneProblem tone = iota // red
	toneWarning             // yellow
	toneOver                // green
	toneNews                // blue
)

func (n Notification) tone() tone {
	switch {
	case n.Change == "ended":
		return toneOver
	case n.Kind == "panel_update":
		return toneNews
	case n.Kind == "critical_vulnerability", n.Kind == "certificate_expiring" && n.Stage != "expired":
		return toneWarning
	}
	return toneProblem
}

// mark carries no meaning of its own: the title's words do.
func (t tone) mark() string {
	return [...]string{"🔴", "🟡", "🟢", "🔵"}[t]
}

// lines is what a message says under n's title. when writes a moment, escape
// protects what came from a name.
func (n Notification) lines(when func(time.Time) string, escape func(string) string) []string {
	var out []string
	for _, s := range []string{n.Where, n.Text} {
		if s != "" {
			out = append(out, escape(s))
		}
	}
	if n.Change == "ended" {
		return out
	}
	switch n.Kind {
	case "service_down", "database_down", "disk_high":
		out = append(out, "Since "+when(n.Since))
	case "certificate_expiring": // its text holds the date that matters
	default:
		out = append(out, "At "+when(n.Since))
	}
	if n.URL != "" {
		out = append(out, n.URL)
	}
	return out
}

// units is s's length as Telegram and Discord count it: in UTF-16 code units.
func units(s string) int { return len(utf16.Encode([]rune(s))) }

// cutUnits cuts s to n units without splitting a character.
func cutUnits(s string, n int) string {
	if units(s) <= n {
		return s
	}
	var b strings.Builder
	left := n - 1
	for _, r := range s {
		if left -= max(utf16.RuneLen(r), 1); left < 0 {
			break
		}
		b.WriteRune(r)
	}
	return b.String() + "…"
}
