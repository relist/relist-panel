package alerts

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"relist-panel/internal/alerts/send"
)

const panelURL = "https://panel.example.com"

// said is one message a fakeClient was asked to send.
type said struct {
	At      time.Duration // since the test began
	Channel string        // the last part of its secret
	Titles  []string
	Message send.Message
}

// fakeClient joins like the real one and answers what answer says.
type fakeClient struct {
	start  time.Time
	mu     sync.Mutex
	all    []said
	answer func(ctx context.Context, channel string) error
}

func (c *fakeClient) Fit(t send.Target, ns []send.Notification) int { return send.New().Fit(t, ns) }

func (c *fakeClient) Send(ctx context.Context, t send.Target, m send.Message) error {
	channel := t.Secret[strings.LastIndex(t.Secret, "/")+1:]
	s := said{At: time.Since(c.start), Channel: channel, Message: m}
	for _, n := range m.Notifications {
		s.Titles = append(s.Titles, n.Title)
	}
	c.mu.Lock()
	c.all = append(c.all, s)
	answer := c.answer
	c.mu.Unlock()
	if answer == nil {
		return nil
	}
	return answer(ctx, channel)
}

func (c *fakeClient) say(answer func(ctx context.Context, channel string) error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.answer = answer
}

func (c *fakeClient) sent() []said {
	c.mu.Lock()
	defer c.mu.Unlock()
	return slices.Clone(c.all)
}

func (c *fakeClient) times() []time.Duration {
	var out []time.Duration
	for _, s := range c.sent() {
		out = append(out, s.At)
	}
	return out
}

type senderTest struct {
	*Service
	db     *sql.DB
	store  *Store
	client *fakeClient
	update atomic.Bool // a Panel update's lock
}

// inBubble runs f on a fake clock, with a Service whose sender is not running.
func inBubble(t *testing.T, f func(t *testing.T, s *senderTest)) {
	synctest.Test(t, func(t *testing.T) {
		db := openDB(t)
		s := &senderTest{db: db, store: NewStore(db), client: &fakeClient{start: time.Now()}}
		s.Service = s.service()
		f(t, s)
	})
}

func (s *senderTest) service() *Service {
	return New(Deps{Store: s.store, PanelURL: panelURL, Client: s.client, UpdateLocked: s.update.Load,
		MigrationLocked: func(context.Context) (bool, error) { return true, nil }})
}

// run starts a sender and returns what stops it and waits for it.
func run(s *Service) (stop func()) {
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { defer close(done); s.Run(ctx) }()
	return func() { cancel(); <-done }
}

func (s *senderTest) raise(t *testing.T, e Event) {
	t.Helper()
	must(t, s.Raise(context.Background(), e))
}

func (s *senderTest) statuses(t *testing.T) string {
	t.Helper()
	var out []string
	for _, r := range rowsOf(t, s.db) {
		out = append(out, r.Status)
	}
	return strings.Join(out, " ")
}

func failed(n int) Event { return DeploymentFailed(shop, n, "build", "", time.Now()) }

func refuse(err *send.Error) func(context.Context, string) error {
	return func(context.Context, string) error { return err }
}

func TestSendsInOrderAndJoins(t *testing.T) {
	inBubble(t, func(t *testing.T, s *senderTest) {
		_, err := s.store.CreateChannel(t.Context(), Channel{Name: "d", Type: TypeDiscord, Secret: "https://discord.com/api/webhooks/1/d"}, time.Now())
		must(t, err)
		var want []string
		for i := range 12 {
			s.raise(t, failed(i))
			want = append(want, fmt.Sprintf("Deployment failed: shop #%d", i))
		}
		defer run(s.Service)()
		time.Sleep(time.Minute)
		got := s.client.sent()
		if len(got) != 2 || !slices.Equal(got[0].Titles, want[:10]) || !slices.Equal(got[1].Titles, want[10:]) {
			t.Fatalf("messages = %v", got)
		}
		if got[0].At != 0 || got[1].At != 3*time.Second {
			t.Errorf("sent at %v, want 0 and 3s", s.client.times())
		}
		if n := count(t, s.db, `SELECT COUNT(*) FROM notifications WHERE status = 'sent' AND attempts = 1 AND finished_at IS NOT NULL`); n != 12 {
			t.Errorf("%d rows are sent, want 12", n)
		}
	})
}

func TestWakesForANewAlert(t *testing.T) {
	inBubble(t, func(t *testing.T, s *senderTest) {
		addChannel(t, s.store, "a")
		defer run(s.Service)()
		time.Sleep(10 * time.Second)
		s.raise(t, failed(1))
		time.Sleep(time.Second)
		s.raise(t, failed(2))
		time.Sleep(time.Minute)
		if got := s.client.times(); !slices.Equal(got, []time.Duration{10 * time.Second, 13 * time.Second}) {
			t.Fatalf("sent at %v, want 10s and 13s", got)
		}
	})
}

func TestRetryTimes(t *testing.T) {
	inBubble(t, func(t *testing.T, s *senderTest) {
		addChannel(t, s.store, "a")
		s.client.say(refuse(&send.Error{Msg: "503 Service Unavailable", Retry: true}))
		s.raise(t, failed(1))
		defer run(s.Service)()
		time.Sleep(time.Hour + 42*time.Minute)
		if got := s.statuses(t); got != "pending" {
			t.Fatalf("before the 6th attempt: %s", got)
		}
		time.Sleep(24 * time.Hour)
		want := []time.Duration{0, 30 * time.Second, 150 * time.Second, 750 * time.Second, 2550 * time.Second, 6150 * time.Second}
		if got := s.client.times(); !slices.Equal(got, want) {
			t.Errorf("sent at %v\nwant %v", got, want)
		}
		if n := count(t, s.db, `SELECT COUNT(*) FROM notifications WHERE status = 'failed' AND attempts = 6 AND error = '503 Service Unavailable'`); n != 1 {
			t.Errorf("the row is not failed after 6 attempts: %s", s.statuses(t))
		}
	})
}

func TestRetryAfterWinsWhenLonger(t *testing.T) {
	for after, want := range map[time.Duration]time.Duration{5 * time.Minute: 5 * time.Minute, time.Second: 30 * time.Second} {
		inBubble(t, func(t *testing.T, s *senderTest) {
			addChannel(t, s.store, "a")
			s.client.say(refuse(&send.Error{Msg: "429 Too Many Requests", Retry: true, After: after}))
			s.raise(t, failed(1))
			defer run(s.Service)()
			time.Sleep(want + time.Second)
			if got := s.client.times(); !slices.Equal(got, []time.Duration{0, want}) {
				t.Errorf("Retry-After %s: sent at %v, want 0 and %s", after, got, want)
			}
		})
	}
}

func TestLaterRowsWaitBehindAFailingOne(t *testing.T) {
	inBubble(t, func(t *testing.T, s *senderTest) {
		addChannel(t, s.store, "a")
		s.client.say(refuse(&send.Error{Msg: "503", Retry: true}))
		s.raise(t, failed(1))
		defer run(s.Service)()
		time.Sleep(10 * time.Second)
		s.raise(t, failed(2))
		s.client.say(nil)
		time.Sleep(time.Minute)
		got := s.client.sent()
		if len(got) != 2 || got[1].At != 30*time.Second || len(got[1].Titles) != 2 {
			t.Fatalf("messages = %v, want the second at 30s with both", got)
		}
	})
}

func TestARowThatJoinedLateHasItsOwnAttempts(t *testing.T) {
	inBubble(t, func(t *testing.T, s *senderTest) {
		addChannel(t, s.store, "a")
		s.client.say(refuse(&send.Error{Msg: "503", Retry: true}))
		s.raise(t, failed(1))
		defer run(s.Service)()
		time.Sleep(time.Hour) // five attempts made
		s.raise(t, failed(2))
		time.Sleep(44 * time.Minute) // the sixth, with both
		if got := s.statuses(t); got != "failed pending" {
			t.Fatalf("after the sixth attempt: %s, want failed pending", got)
		}
		if got := s.client.times(); got[len(got)-1] != 6150*time.Second+30*time.Second {
			t.Errorf("the later one was tried at %v, want 30s after its first", got[len(got)-1])
		}
	})
}

func TestAHungChannelHoldsOnlyItself(t *testing.T) {
	inBubble(t, func(t *testing.T, s *senderTest) {
		addChannel(t, s.store, "hung")
		addChannel(t, s.store, "ok")
		s.client.say(func(ctx context.Context, channel string) error {
			if channel == "hung" {
				<-ctx.Done()
				return &send.Error{Msg: "no answer in time", Retry: true}
			}
			return nil
		})
		s.raise(t, failed(1))
		stop := run(s.Service)
		time.Sleep(time.Second)
		if n := count(t, s.db, `SELECT COUNT(*) FROM notifications WHERE status = 'sent'`); n != 1 {
			t.Errorf("%d sent, want the other channel's", n)
		}
		stop()
	})
}

func TestAFasterChannelIsNotHeldForLong(t *testing.T) {
	inBubble(t, func(t *testing.T, s *senderTest) {
		addChannel(t, s.store, "slow")
		addChannel(t, s.store, "ok")
		s.client.say(func(_ context.Context, channel string) error {
			if channel == "slow" {
				time.Sleep(10 * time.Second)
				return &send.Error{Msg: "no answer in time", Retry: true}
			}
			return nil
		})
		s.raise(t, failed(1))
		defer run(s.Service)()
		time.Sleep(time.Second)
		s.raise(t, failed(2))
		time.Sleep(10 * time.Second)
		got := []time.Duration{}
		for _, m := range s.client.sent() {
			if m.Channel == "ok" {
				got = append(got, m.At)
			}
		}
		if len(got) != 2 || got[1] > 10*time.Second {
			t.Fatalf("the other channel was served at %v, want the second within one timeout", got)
		}
	})
}

func TestPermanentFailureThenRepair(t *testing.T) {
	inBubble(t, func(t *testing.T, s *senderTest) {
		ctx := t.Context()
		a := addChannel(t, s.store, "a")
		s.client.say(refuse(&send.Error{Msg: "401 Unauthorized"}))
		s.raise(t, DiskHigh(90, 1, time.Now()))
		s.raise(t, failed(1))
		s.raise(t, ServiceDown(shop, "web", "x", time.Now()))
		defer run(s.Service)()
		time.Sleep(time.Hour)
		if got := s.statuses(t); got != "failed failed failed" || len(s.client.sent()) != 1 {
			t.Fatalf("statuses = %s after %d messages, want all failed after one", got, len(s.client.sent()))
		}
		open, err := s.store.OpenAlerts(ctx)
		must(t, err)
		must(t, s.End(ctx, open[1].ID, "Service back: web", "x"))
		s.client.say(nil)
		c, err := s.Test(ctx, a.ID)
		must(t, err)
		if !c.LastTestOK || c.LastTestAt == nil || !c.LastTestAt.Equal(time.Now()) || c.LastTestError != "" {
			t.Errorf("channel = %+v", c)
		}
		time.Sleep(time.Minute)
		got := s.client.sent()
		if len(got) != 3 || !got[1].Message.Test || !slices.Equal(got[2].Titles, []string{"Disk almost full"}) || got[2].At-got[1].At != 3*time.Second {
			t.Fatalf("messages = %v, want the test and 3s later what is still wrong", got)
		}
		if got := s.statuses(t); got != "sent failed failed" {
			t.Errorf("statuses = %s", got)
		}
	})
}

// A wrong port or a proxy's 502 is tried again, up to an hour later. Once it is
// repaired nothing has to wait that long, also what came after it.
func TestGoodTestSendsWhatWaits(t *testing.T) {
	inBubble(t, func(t *testing.T, s *senderTest) {
		a := addChannel(t, s.store, "a")
		addChannel(t, s.store, "b")
		s.client.say(refuse(&send.Error{Msg: "502 Bad Gateway", Retry: true}))
		s.raise(t, failed(1))
		defer run(s.Service)()
		time.Sleep(43 * time.Minute) // the fifth attempt was at 42:30, the last is an hour later
		s.raise(t, failed(2))
		time.Sleep(time.Minute)
		before := len(s.client.sent())
		s.client.say(func(_ context.Context, channel string) error {
			if channel == "b" {
				return &send.Error{Msg: "502 Bad Gateway", Retry: true}
			}
			return nil
		})
		c, err := s.Test(t.Context(), a.ID)
		must(t, err)
		if !c.LastTestOK {
			t.Fatalf("channel = %+v", c)
		}
		time.Sleep(10 * time.Second)
		got := s.client.sent()[before:]
		if len(got) != 2 || !got[0].Message.Test || got[1].Channel != "a" || len(got[1].Titles) != 2 || got[1].At-got[0].At != 3*time.Second {
			t.Fatalf("messages = %+v, want the test and 3s later both that waited", got)
		}
		for _, r := range rowsOf(t, s.db) {
			if want := map[string]string{"a": "sent", "b": "pending"}[r.Channel]; r.Status != want {
				t.Errorf("row = %+v, want %s", r, want)
			}
		}
	})
}

func TestGoodTestStartsTheRetriesOver(t *testing.T) {
	inBubble(t, func(t *testing.T, s *senderTest) {
		a := addChannel(t, s.store, "a")
		s.client.say(refuse(&send.Error{Msg: "502 Bad Gateway", Retry: true}))
		s.raise(t, failed(1))
		defer run(s.Service)()
		time.Sleep(43 * time.Minute) // one attempt is left
		s.client.say(nil)
		_, err := s.Test(t.Context(), a.ID)
		must(t, err)
		s.client.say(refuse(&send.Error{Msg: "502 Bad Gateway", Retry: true})) // broken again before the 3 seconds are over
		time.Sleep(10 * time.Second)
		if got := s.statuses(t); got != "pending" {
			t.Fatalf("status = %s, want it to be tried again", got)
		}
		s.client.say(nil)
		time.Sleep(30 * time.Second)
		if got := s.statuses(t); got != "sent" {
			t.Errorf("status = %s 30 seconds later", got)
		}
	})
}

func TestFailedTestDoesNotRequeue(t *testing.T) {
	inBubble(t, func(t *testing.T, s *senderTest) {
		a := addChannel(t, s.store, "a")
		s.client.say(refuse(&send.Error{Msg: "401 Unauthorized"}))
		s.raise(t, DiskHigh(90, 1, time.Now()))
		defer run(s.Service)()
		time.Sleep(time.Minute)
		c, err := s.Test(t.Context(), a.ID)
		must(t, err)
		if c.LastTestOK || c.LastTestError != "401 Unauthorized" || c.LastTestAt == nil {
			t.Errorf("channel = %+v", c)
		}
		time.Sleep(time.Hour)
		if got := s.statuses(t); got != "failed" || len(s.client.sent()) != 2 {
			t.Fatalf("statuses = %s after %d messages", got, len(s.client.sent()))
		}
		if _, err := s.Test(t.Context(), 99); !errors.Is(err, ErrNotFound) {
			t.Errorf("a missing channel: %v", err)
		}
	})
}

func TestUpdateLockStopsTheSender(t *testing.T) {
	inBubble(t, func(t *testing.T, s *senderTest) {
		s.raise(t, failed(0))
		_, err := s.db.Exec(`UPDATE alerts SET opened_at = ?`, time.Now().Add(-40*24*time.Hour).Unix())
		must(t, err)
		addChannel(t, s.store, "a")
		s.raise(t, failed(1))
		s.update.Store(true)
		defer run(s.Service)()
		time.Sleep(2 * time.Hour)
		if len(s.client.sent()) != 0 || s.statuses(t) != "pending" || count(t, s.db, `SELECT COUNT(*) FROM alerts`) != 2 {
			t.Fatalf("under the lock: %d messages, rows %s", len(s.client.sent()), s.statuses(t))
		}
		s.update.Store(false)
		time.Sleep(time.Minute)
		if len(s.client.sent()) != 1 || s.statuses(t) != "sent" || count(t, s.db, `SELECT COUNT(*) FROM alerts`) != 1 {
			t.Fatalf("after the lock: %d messages, rows %s", len(s.client.sent()), s.statuses(t))
		}
	})
}

func TestWaitIdleWaitsForAMessageInFlight(t *testing.T) {
	inBubble(t, func(t *testing.T, s *senderTest) {
		addChannel(t, s.store, "a")
		s.client.say(func(context.Context, string) error { time.Sleep(5 * time.Second); return nil })
		s.raise(t, failed(1))
		defer run(s.Service)()
		time.Sleep(time.Second)
		s.update.Store(true)
		short, cancel := context.WithTimeout(t.Context(), time.Second)
		defer cancel()
		if err := s.WaitIdle(short); !errors.Is(err, context.DeadlineExceeded) {
			t.Fatalf("WaitIdle = %v with a message in flight", err)
		}
		must(t, s.WaitIdle(t.Context()))
		if got := s.statuses(t); got != "sent" {
			t.Fatalf("idle with the row %s", got)
		}
	})
}

func TestChannelDeletedWithRowsWaiting(t *testing.T) {
	inBubble(t, func(t *testing.T, s *senderTest) {
		waiting, inFlight := addChannel(t, s.store, "waiting"), addChannel(t, s.store, "inflight")
		addChannel(t, s.store, "ok")
		s.client.say(func(_ context.Context, channel string) error {
			if channel == "inflight" {
				return s.store.DeleteChannel(context.Background(), inFlight.ID)
			}
			return nil
		})
		s.raise(t, failed(1))
		must(t, s.store.DeleteChannel(t.Context(), waiting.ID))
		defer run(s.Service)()
		time.Sleep(time.Second)
		s.raise(t, failed(2))
		time.Sleep(time.Minute)
		for _, m := range s.client.sent() {
			if m.Channel == "waiting" {
				t.Errorf("a deleted channel was sent %v", m.Titles)
			}
		}
		if got := s.statuses(t); got != "sent sent" {
			t.Errorf("rows = %s", got)
		}
	})
}

func TestQueuedRowsAreSentAfterARestart(t *testing.T) {
	inBubble(t, func(t *testing.T, s *senderTest) {
		addChannel(t, s.store, "a")
		s.client.say(func(ctx context.Context, _ string) error {
			<-ctx.Done()
			return &send.Error{Msg: "no answer in time", Retry: true}
		})
		s.raise(t, failed(1))
		stop := run(s.Service)
		time.Sleep(time.Second)
		stop()
		if n := count(t, s.db, `SELECT COUNT(*) FROM notifications WHERE status = 'pending' AND attempts = 0 AND error = ''`); n != 1 {
			t.Fatal("a send cut off by the shutdown counted as an attempt")
		}
		s.client.say(nil)
		defer run(s.service())()
		time.Sleep(time.Second)
		if got := s.statuses(t); got != "sent" {
			t.Fatalf("after the restart: %s", got)
		}
	})
}

// A full disk is one of the problems reported, and it also stops the panel
// from storing that a message was sent.
func TestAResultThatCannotBeStoredIsNotSentAgain(t *testing.T) {
	inBubble(t, func(t *testing.T, s *senderTest) {
		addChannel(t, s.store, "a")
		s.raise(t, DiskHigh(99, 1, time.Now()))
		_, err := s.db.Exec(`CREATE TRIGGER full BEFORE UPDATE ON notifications BEGIN SELECT RAISE(ABORT, 'disk full'); END`)
		must(t, err)
		defer run(s.Service)()
		time.Sleep(10 * time.Minute)
		if n := len(s.client.sent()); n != 1 {
			t.Fatalf("sent %d times", n)
		}
		_, err = s.db.Exec(`DROP TRIGGER full`)
		must(t, err)
		time.Sleep(time.Minute)
		s.raise(t, failed(1))
		time.Sleep(time.Minute)
		if got := s.client.sent(); len(got) != 2 || len(got[1].Titles) != 1 || s.statuses(t) != "sent sent" {
			t.Fatalf("messages = %v, rows %s", got, s.statuses(t))
		}
	})
}

func TestDetailNeverLeaves(t *testing.T) {
	inBubble(t, func(t *testing.T, s *senderTest) {
		addChannel(t, s.store, "a")
		since := time.Now()
		s.raise(t, BackupFailed(3, "main", "2 of 5 databases failed", "password=hunter2", since))
		s.raise(t, ServiceDown(shop, "web", "Stopped", since))
		open, err := s.store.OpenAlerts(t.Context())
		must(t, err)
		time.Sleep(time.Minute)
		must(t, s.End(t.Context(), open[0].ID, "Service back: web", "Down for 1 minute"))
		defer run(s.Service)()
		time.Sleep(time.Minute)
		got := s.client.sent()
		if len(got) != 1 {
			t.Fatalf("messages = %v", got)
		}
		m := got[0].Message
		raw, err := json.Marshal(m)
		must(t, err)
		if strings.Contains(string(raw), "hunter2") {
			t.Fatalf("the message holds the error's own text: %s", raw)
		}
		ended := since.Add(time.Minute).UTC()
		place, link := "my-saas / production / shop", panelURL+"/projects/1/env/2/compose/3/monitor"
		want := send.Message{PanelURL: panelURL, SentAt: ended, Notifications: []send.Notification{
			{AlertID: 1, Kind: "backup_failed", Change: "opened", Title: "Scheduled backup failed: main", Text: "2 of 5 databases failed", URL: panelURL + "/databases/3?tab=backups", Since: since.UTC()},
			{AlertID: 2, Kind: "service_down", Change: "opened", Title: "Service down: web", Text: "Stopped", Where: place, URL: link, Since: since.UTC()},
			{AlertID: 2, Kind: "service_down", Change: "ended", Title: "Service back: web", Text: "Down for 1 minute", Where: place, URL: link, Since: since.UTC(), EndedAt: &ended},
		}}
		wantRaw, err := json.Marshal(want)
		must(t, err)
		if string(raw) != string(wantRaw) {
			t.Errorf("message = %s\nwant %s", raw, wantRaw)
		}
	})
}

func TestNoLinksWithoutADomain(t *testing.T) {
	inBubble(t, func(t *testing.T, s *senderTest) {
		addChannel(t, s.store, "a")
		s.raise(t, failed(1))
		defer run(New(Deps{Store: s.store, Client: s.client}))()
		time.Sleep(time.Second)
		if got := s.client.sent(); len(got) != 1 || got[0].Message.Notifications[0].URL != "" {
			t.Fatalf("messages = %+v", got)
		}
	})
}
