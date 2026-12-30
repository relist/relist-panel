package alerts

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"relist-panel/internal/alerts/send"
	"relist-panel/internal/audit"
)

// RegisterRoutes adds the Alerts and Notification channels routes. All of them
// are admin-only (authz.Routes leaves them out).
func (s *Service) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/alerts", s.listAlerts)
	mux.HandleFunc("GET /api/alerts/summary", s.summary)
	mux.HandleFunc("GET /api/notification-channels", s.listChannels)
	mux.HandleFunc("POST /api/notification-channels", s.createChannel)
	mux.HandleFunc("PUT /api/notification-channels/{id}", s.updateChannel)
	mux.HandleFunc("PUT /api/notification-channels/{id}/kinds", s.setKind)
	mux.HandleFunc("DELETE /api/notification-channels/{id}", s.deleteChannel)
	mux.HandleFunc("POST /api/notification-channels/{id}/test", s.testChannel)
}

type telegramJSON struct {
	ChatID  string `json:"chatId"`
	TopicID string `json:"topicId"`
}

type deliveryJSON struct {
	At    time.Time `json:"at"`
	OK    bool      `json:"ok"`
	Error string    `json:"error"`
}

// channelJSON is a channel as the browser sees it. It never carries a secret:
// of a webhook's URL it has the host.
type channelJSON struct {
	ID            int64         `json:"id"`
	Name          string        `json:"name"`
	Type          string        `json:"type"`
	Kinds         []Kind        `json:"kinds"`
	Telegram      *telegramJSON `json:"telegram"`
	Host          string        `json:"host"`
	Signed        bool          `json:"signed"`
	LastTestAt    *time.Time    `json:"lastTestAt"`
	LastTestOK    bool          `json:"lastTestOk"`
	LastTestError string        `json:"lastTestError"`
	LastDelivery  *deliveryJSON `json:"lastDelivery"`
}

func toJSON(c Channel) channelJSON {
	out := channelJSON{ID: c.ID, Name: c.Name, Type: c.Type, Kinds: c.Kinds, Host: c.Host, Signed: c.SigningSecret != "",
		LastTestAt: c.LastTestAt, LastTestOK: c.LastTestOK, LastTestError: c.LastTestError}
	if c.Type == TypeTelegram {
		out.Telegram = &telegramJSON{ChatID: c.ChatID, TopicID: c.TopicID}
	}
	if c.LastDelivery != nil {
		d := deliveryJSON(*c.LastDelivery)
		out.LastDelivery = &d
	}
	return out
}

func (s *Service) listChannels(w http.ResponseWriter, r *http.Request) {
	list, err := s.d.Store.Channels(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not list Notification channels")
		return
	}
	out := make([]channelJSON, len(list))
	for i, c := range list {
		out[i] = toJSON(c)
	}
	writeJSON(w, http.StatusOK, out)
}

// input is the form of a channel. A blank secret keeps the stored one.
type input struct {
	Name     string `json:"name"`
	Type     string `json:"type"`
	Telegram struct {
		BotToken string `json:"botToken"`
		telegramJSON
	} `json:"telegram"`
	Discord struct {
		URL string `json:"url"`
	} `json:"discord"`
	Webhook struct {
		URL           string `json:"url"`
		Signed        bool   `json:"signed"`
		SigningSecret string `json:"signingSecret"`
	} `json:"webhook"`
}

// readInput decodes and checks a form over old, which is the zero Channel for
// a new one.
func readInput(w http.ResponseWriter, r *http.Request, old Channel) (Channel, bool) {
	var in input
	if !decode(w, r, &in) {
		return Channel{}, false
	}
	refuse := func(field, msg string) (Channel, bool) {
		writeFieldError(w, http.StatusUnprocessableEntity, field, msg)
		return Channel{}, false
	}
	c := old
	if c.Name = strings.TrimSpace(in.Name); c.Name == "" {
		return refuse("name", "name is required")
	}
	if old.Type != "" && in.Type != old.Type {
		return refuse("type", "the type of a Notification channel cannot change")
	}
	c.Type = in.Type
	secret := ""
	switch in.Type {
	case TypeTelegram:
		secret = in.Telegram.BotToken
		c.ChatID, c.TopicID = strings.TrimSpace(in.Telegram.ChatID), strings.TrimSpace(in.Telegram.TopicID)
	case TypeDiscord:
		secret = in.Discord.URL
	case TypeWebhook:
		secret = in.Webhook.URL
		signing := strings.TrimSpace(in.Webhook.SigningSecret)
		switch {
		case !in.Webhook.Signed:
			c.SigningSecret = ""
		case signing != "":
			c.SigningSecret = signing
		case c.SigningSecret == "":
			return refuse("signingSecret", "enter a signing secret")
		}
	default:
		return refuse("type", `type must be "telegram", "discord" or "webhook"`)
	}
	if secret = strings.TrimSpace(secret); secret != "" {
		c.Secret = secret
	}
	if field, msg := send.CheckTarget(target(c)); field != "" {
		return refuse(field, msg)
	}
	if c.Type != TypeTelegram {
		u, err := url.Parse(c.Secret)
		if err != nil {
			return refuse("url", "enter a valid URL")
		}
		c.Host = u.Host
	}
	return c, true
}

func (s *Service) createChannel(w http.ResponseWriter, r *http.Request) {
	in, ok := readInput(w, r, Channel{})
	if !ok {
		return
	}
	audit.Target(r.Context(), in.Name)
	c, err := s.d.Store.CreateChannel(r.Context(), in, s.d.Now())
	if err != nil {
		writeStoreError(w, err, "could not save the Notification channel")
		return
	}
	writeJSON(w, http.StatusCreated, toJSON(c))
}

func (s *Service) updateChannel(w http.ResponseWriter, r *http.Request) {
	old, ok := s.channel(w, r)
	if !ok {
		return
	}
	in, ok := readInput(w, r, old)
	if !ok {
		return
	}
	if err := s.d.Store.UpdateChannel(r.Context(), in, s.d.Now()); err != nil {
		writeStoreError(w, err, "could not save the Notification channel")
		return
	}
	s.answerChannel(w, r, old.ID)
}

func (s *Service) setKind(w http.ResponseWriter, r *http.Request) {
	c, ok := s.channel(w, r)
	if !ok {
		return
	}
	var in struct {
		Kind Kind  `json:"kind"`
		On   *bool `json:"on"`
	}
	if !decode(w, r, &in) {
		return
	}
	if in.On == nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if !in.Kind.Valid() {
		writeFieldError(w, http.StatusUnprocessableEntity, "kind", "there is no such alert")
		return
	}
	audit.Detail(r.Context(), "kind", string(in.Kind))
	audit.Detail(r.Context(), "on", *in.On)
	err := s.d.Store.SetKind(r.Context(), c.ID, in.Kind, *in.On, s.d.Now())
	if errors.Is(err, ErrLastKind) {
		writeError(w, http.StatusConflict, c.Name+" needs at least one alert")
		return
	}
	if err != nil {
		writeStoreError(w, err, "could not save the Notification channel")
		return
	}
	s.answerChannel(w, r, c.ID)
}

func (s *Service) deleteChannel(w http.ResponseWriter, r *http.Request) {
	c, ok := s.channel(w, r)
	if !ok {
		return
	}
	if err := s.d.Store.DeleteChannel(r.Context(), c.ID); err != nil {
		writeStoreError(w, err, "could not delete the Notification channel")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// testChannel sends a test message. One that fails is an answer, not an error:
// 200 with the failure stored.
func (s *Service) testChannel(w http.ResponseWriter, r *http.Request) {
	c, ok := s.channel(w, r)
	if !ok {
		return
	}
	c, err := s.Test(r.Context(), c.ID)
	if err != nil {
		writeStoreError(w, err, "could not record the test")
		return
	}
	writeJSON(w, http.StatusOK, toJSON(c))
}

// channel reads the channel a route names, which becomes the event's target.
func (s *Service) channel(w http.ResponseWriter, r *http.Request) (Channel, bool) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid id")
		return Channel{}, false
	}
	c, err := s.d.Store.Channel(r.Context(), id)
	if err != nil {
		writeStoreError(w, err, "could not read the Notification channel")
		return Channel{}, false
	}
	audit.Target(r.Context(), c.Name)
	return c, true
}

func (s *Service) answerChannel(w http.ResponseWriter, r *http.Request, id int64) {
	c, err := s.d.Store.Channel(r.Context(), id)
	if err != nil {
		writeStoreError(w, err, "could not read the Notification channel")
		return
	}
	audit.Target(r.Context(), c.Name)
	writeJSON(w, http.StatusOK, toJSON(c))
}

type notificationJSON struct {
	ChannelID   int64      `json:"channelId"`
	ChannelName string     `json:"channelName"`
	Change      string     `json:"change"`
	Status      string     `json:"status"`
	Error       string     `json:"error"`
	CreatedAt   time.Time  `json:"createdAt"`
	FinishedAt  *time.Time `json:"finishedAt"`
}

type alertJSON struct {
	ID            int64              `json:"id"`
	Kind          Kind               `json:"kind"`
	Lasting       bool               `json:"lasting"`
	Stage         string             `json:"stage"`
	Title         string             `json:"title"`
	Place         string             `json:"place"`
	Text          string             `json:"text"`
	Detail        string             `json:"detail"`
	Path          string             `json:"path"`
	Since         time.Time          `json:"since"`
	OpenedAt      time.Time          `json:"openedAt"`
	ClosedAt      *time.Time         `json:"closedAt"`
	CloseReason   string             `json:"closeReason"`
	Notifications []notificationJSON `json:"notifications"`
}

const (
	defaultPage = 50
	maxPage     = 200
)

// listAlerts answers a page of Alerts, newest first, with who was told of each.
func (s *Service) listAlerts(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	page := Page{Limit: defaultPage, Open: q.Get("state") == "open"}
	if state := q.Get("state"); state != "" && state != "open" && state != "all" {
		writeError(w, http.StatusBadRequest, `state must be "open" or "all"`)
		return
	}
	for name, into := range map[string]*int64{"limit": &page.Limit, "before": &page.Before} {
		if raw := q.Get(name); raw != "" {
			n, err := strconv.ParseInt(raw, 10, 64)
			if err != nil || n < 1 {
				writeError(w, http.StatusBadRequest, fmt.Sprintf("%s must be a positive number", name))
				return
			}
			*into = n
		}
	}
	page.Limit = min(page.Limit, maxPage)
	list, more, err := s.d.Store.Alerts(r.Context(), page)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not list alerts")
		return
	}
	out := make([]alertJSON, len(list))
	for i, a := range list {
		out[i] = alertJSON{ID: a.ID, Kind: a.Kind, Lasting: a.Lasting, Stage: a.Stage, Title: a.Title, Place: a.Place, Text: a.Text,
			Detail: a.Detail, Path: a.Path, Since: a.Since, OpenedAt: a.OpenedAt, ClosedAt: a.ClosedAt, CloseReason: a.CloseReason,
			Notifications: make([]notificationJSON, len(a.Told))}
		for j, n := range a.Told {
			out[i].Notifications[j] = notificationJSON(n)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": out, "more": more})
}

// summary is what the bell shows: how many Alerts are open, and the channels
// that did not get their last message and had no good Send test since.
func (s *Service) summary(w http.ResponseWriter, r *http.Request) {
	open, err := s.d.Store.OpenCount(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not count alerts")
		return
	}
	channels, err := s.d.Store.Channels(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not list Notification channels")
		return
	}
	type failingJSON struct {
		ID    int64  `json:"id"`
		Name  string `json:"name"`
		Error string `json:"error"`
	}
	failing := []failingJSON{}
	for _, c := range channels {
		last := c.LastDelivery
		if last == nil || last.OK || c.LastTestOK && c.LastTestAt != nil && !c.LastTestAt.Before(last.At) {
			continue
		}
		failing = append(failing, failingJSON{ID: c.ID, Name: c.Name, Error: last.Error})
	}
	writeJSON(w, http.StatusOK, map[string]any{"open": open, "failing": failing})
}

func decode(w http.ResponseWriter, r *http.Request, into any) bool {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(into); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return false
	}
	return true
}

func writeStoreError(w http.ResponseWriter, err error, fallback string) {
	switch {
	case errors.Is(err, ErrDuplicateName):
		writeFieldError(w, http.StatusConflict, "name", err.Error())
	case errors.Is(err, ErrNotFound):
		writeError(w, http.StatusNotFound, "not found")
	default:
		writeError(w, http.StatusInternalServerError, fallback)
	}
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func writeError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]string{"error": message})
}

func writeFieldError(w http.ResponseWriter, status int, field, message string) {
	writeJSON(w, status, map[string]string{"error": message, "field": field})
}
