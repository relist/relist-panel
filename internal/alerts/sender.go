package alerts

import (
	"context"
	"errors"
	"log"
	"sync"
	"time"

	"relist-panel/internal/alerts/send"
	"relist-panel/internal/safely"
)

const (
	// messageGap is the least time between two messages of one channel:
	// Telegram allows 20 a minute in a group.
	messageGap = 3 * time.Second
	// idleCheck is how long the sender waits with nothing due, and before it
	// tries again when it could not work.
	idleCheck  = 30 * time.Second
	pruneEvery = time.Hour
)

// retryAfter is the wait after each failed attempt. The attempt after the last
// wait is the last one.
var retryAfter = [...]time.Duration{30 * time.Second, 2 * time.Minute, 10 * time.Minute, 30 * time.Minute, time.Hour}

// Client is a send.Client, replaced in tests.
type Client interface {
	Fit(send.Target, []send.Notification) int
	Send(context.Context, send.Target, send.Message) error
}

// outbox is what the sender remembers between passes.
type outbox struct {
	mu sync.Mutex
	// free is when a channel may get its next message.
	free map[int64]time.Time
	// unsaved is what a channel's last message came to, when that could not be
	// stored: on a full disk, say. The channel gets nothing more until it is,
	// or it would get the same message again and again.
	unsaved map[int64]func(context.Context) error
}

// Run sends queued Notifications and deletes old Alerts until ctx ends.
func (s *Service) Run(ctx context.Context) {
	var pruned time.Time
	for ctx.Err() == nil {
		wait := idleCheck
		safely.Do("alerts: sender", func() { wait = s.pass(ctx, &pruned) })
		select {
		case <-ctx.Done():
		case <-s.wake:
		case <-time.After(wait):
		}
	}
}

// pass sends one message to each channel that is due and answers how long to
// wait for the next. Each channel has its own goroutine, so one that never
// answers costs the others one request's timeout.
func (s *Service) pass(ctx context.Context, pruned *time.Time) time.Duration {
	// Set before the lock is read: a Panel update takes its lock and then
	// waits in WaitIdle, so one of the two always sees the other.
	s.working.Add(1)
	defer s.working.Add(-1)
	if s.d.UpdateLocked() {
		return idleCheck
	}
	now := s.d.Now()
	if now.Sub(*pruned) >= pruneEvery {
		*pruned = now
		if err := s.d.Store.Prune(ctx, now); err != nil && ctx.Err() == nil {
			log.Printf("alerts: delete old alerts: %v", err)
		}
	}
	due, err := s.d.Store.Due(ctx, now)
	if err != nil {
		if ctx.Err() == nil {
			log.Printf("alerts: read what to send: %v", err)
		}
		return idleCheck
	}
	var sending sync.WaitGroup
	wait := idleCheck
	for _, b := range due {
		if left := s.freeAt(b.Channel.ID).Sub(now); left > 0 {
			wait = min(wait, left)
			continue
		}
		sending.Go(func() { safely.Do("alerts: send", func() { s.deliver(ctx, b) }) })
	}
	sending.Wait()
	return min(wait, s.untilNext(ctx, now))
}

// untilNext is how long until a channel is due. One that was due already at
// passed is held by something else: its gap, or a result that cannot be stored.
func (s *Service) untilNext(ctx context.Context, passed time.Time) time.Duration {
	next, ok, err := s.d.Store.NextDue(ctx)
	if err != nil || !ok {
		return idleCheck
	}
	now := s.d.Now()
	if next.After(passed) {
		return max(next.Sub(now), 0)
	}
	s.out.mu.Lock()
	defer s.out.mu.Unlock()
	wait := idleCheck
	for _, at := range s.out.free {
		if at.After(now) {
			wait = min(wait, at.Sub(now))
		}
	}
	return wait
}

func (s *Service) freeAt(channelID int64) time.Time {
	s.out.mu.Lock()
	defer s.out.mu.Unlock()
	return s.out.free[channelID]
}

func (s *Service) holdFor(channelID int64, d time.Duration) {
	s.out.mu.Lock()
	defer s.out.mu.Unlock()
	s.out.free[channelID] = s.d.Now().Add(d)
}

func target(c Channel) send.Target {
	return send.Target{Type: c.Type, ChatID: c.ChatID, TopicID: c.TopicID, Secret: c.Secret, SigningSecret: c.SigningSecret}
}

// deliver sends as many of b's rows as fit in one message.
func (s *Service) deliver(ctx context.Context, b Batch) {
	id := b.Channel.ID
	s.out.mu.Lock()
	unsaved := s.out.unsaved[id]
	s.out.mu.Unlock()
	if unsaved != nil {
		s.save(ctx, id, unsaved) // b was read before this: the next pass sends
		return
	}
	notifications := make([]send.Notification, len(b.Rows))
	for i, r := range b.Rows {
		notifications[i] = r.Notification
		if s.d.PanelURL != "" {
			notifications[i].URL = s.d.PanelURL + r.Path
		}
	}
	n := min(max(s.d.Client.Fit(target(b.Channel), notifications), 1), len(b.Rows))
	err := s.send(ctx, b.Channel, send.Message{Notifications: notifications[:n]})
	if err != nil && ctx.Err() != nil {
		return // cut off by the shutdown: it waits for the next start
	}
	s.save(ctx, id, s.result(b.Rows[:n], err, s.d.Now()))
}

// send sends m to c and starts the channel's gap when it is over.
func (s *Service) send(ctx context.Context, c Channel, m send.Message) *send.Error {
	m.PanelURL, m.SentAt = s.d.PanelURL, s.d.Now().UTC()
	err := safely.Call("alerts: send", func() error { return s.d.Client.Send(ctx, target(c), m) })
	s.holdFor(c.ID, messageGap)
	if err == nil {
		return nil
	}
	var failure *send.Error
	if !errors.As(err, &failure) {
		// Only a send.Error is known to hold no secret.
		failure = &send.Error{Msg: "the panel could not send the message", Retry: true}
	}
	return failure
}

// result is what storing the end of one attempt takes.
func (s *Service) result(rows []Row, failure *send.Error, now time.Time) func(context.Context) error {
	var done, again []Row
	switch {
	case failure == nil:
		return func(ctx context.Context) error { return s.d.Store.MarkSent(ctx, idsOf(rows), now) }
	case !failure.Retry:
		done = rows
	default:
		// Each row counts its own attempts: one that joined later has some left.
		for _, r := range rows {
			if r.Attempts >= len(retryAfter) {
				done = append(done, r)
			} else {
				again = append(again, r)
			}
		}
	}
	return func(ctx context.Context) error {
		if len(done) > 0 {
			if err := s.d.Store.MarkFailed(ctx, idsOf(done), failure.Msg, now); err != nil {
				return err
			}
		}
		if len(again) == 0 {
			return nil
		}
		at := now.Add(max(retryAfter[again[0].Attempts], failure.After))
		return s.d.Store.Retry(ctx, idsOf(again), at, failure.Msg)
	}
}

func idsOf(rows []Row) []int64 {
	ids := make([]int64, len(rows))
	for i, r := range rows {
		ids[i] = r.ID
	}
	return ids
}

// save stores a result, also while the panel shuts down, or keeps it.
func (s *Service) save(ctx context.Context, channelID int64, store func(context.Context) error) {
	err := store(context.WithoutCancel(ctx))
	if err != nil {
		log.Printf("alerts: store what notification channel %d got: %v", channelID, err)
		s.holdFor(channelID, idleCheck)
	}
	s.out.mu.Lock()
	defer s.out.mu.Unlock()
	if err != nil {
		s.out.unsaved[channelID] = store
	} else {
		delete(s.out.unsaved, channelID)
	}
}

// WaitIdle returns once no message is being sent, or when ctx ends. Under a
// Panel update's lock the sender stays idle.
func (s *Service) WaitIdle(ctx context.Context) error {
	for s.working.Load() > 0 {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(100 * time.Millisecond):
		}
	}
	return nil
}

// Test sends a test message to a channel once, stores what came of it and
// answers the channel. A good one sends at once what waits for the channel, and
// again what it missed of the Alerts still open. It finishes also when the
// caller goes away.
func (s *Service) Test(ctx context.Context, id int64) (Channel, error) {
	ctx = context.WithoutCancel(ctx)
	s.working.Add(1)
	defer s.working.Add(-1)
	c, err := s.d.Store.Channel(ctx, id)
	if err != nil {
		return Channel{}, err
	}
	msg := ""
	failure := s.send(ctx, c, send.Message{Test: true})
	if failure != nil {
		msg = failure.Msg
	}
	now := s.d.Now()
	if err := s.d.Store.SetTest(ctx, id, failure == nil, msg, now); err != nil {
		return Channel{}, err
	}
	if failure == nil {
		if n, err := s.d.Store.Requeue(ctx, id, now); err != nil {
			return Channel{}, err
		} else if n > 0 {
			s.wakeSender()
		}
	}
	return s.d.Store.Channel(ctx, id)
}
