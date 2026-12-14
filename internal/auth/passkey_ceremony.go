package auth

import (
	"crypto/rand"
	"encoding/base64"
	"sync"
	"time"

	"github.com/go-webauthn/webauthn/webauthn"
)

const (
	// passkeyCeremonyLifetime is how long a passkey prompt's challenge stays
	// good; the browser is told the same timeout.
	passkeyCeremonyLifetime = 5 * time.Minute
	// maxPasskeyCeremonies caps the challenges kept at once. Sign-in options
	// are public, so a script could otherwise fill memory; past the cap the
	// oldest challenge is dropped.
	maxPasskeyCeremonies = 1000
)

type ceremonyKind int

const (
	ceremonyLogin ceremonyKind = iota + 1
	ceremonyRegister
)

// passkeyCeremony is one passkey prompt in flight: the library's session data
// and what the finish must match.
type passkeyCeremony struct {
	kind    ceremonyKind
	session webauthn.SessionData
	// origin is the page's origin the prompt was asked for from; the finish
	// verifies the browser's signed origin against it.
	origin string
	// userID and sessionHash bind a registration to the User and the session
	// that asked for it.
	userID      int64
	sessionHash string
	expires     time.Time
}

// ceremonyStore keeps passkey ceremonies in memory. Each is taken once,
// whether its finish passes or fails. A restart forgets them, which only
// means the User presses the button again.
type ceremonyStore struct {
	mu    sync.Mutex
	now   func() time.Time
	items map[string]*passkeyCeremony
	// order is the ids in the order they were made; with one lifetime for
	// all, that is also the order they expire in. It may hold ids already
	// taken, which are skipped.
	order []string
}

func newCeremonyStore(now func() time.Time) *ceremonyStore {
	return &ceremonyStore{now: now, items: map[string]*passkeyCeremony{}}
}

// put stores c and answers the id the browser sends back with its answer.
func (s *ceremonyStore) put(c passkeyCeremony) (string, error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	id := base64.RawURLEncoding.EncodeToString(raw)

	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	c.expires = now.Add(passkeyCeremonyLifetime)
	s.prune(now)
	for len(s.items) >= maxPasskeyCeremonies && len(s.order) > 0 {
		delete(s.items, s.order[0])
		s.order = s.order[1:]
	}
	s.items[id] = &c
	s.order = append(s.order, id)
	return id, nil
}

// take removes and answers the live ceremony id names, if there is one.
func (s *ceremonyStore) take(id string) (passkeyCeremony, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	c, ok := s.items[id]
	if !ok {
		return passkeyCeremony{}, false
	}
	delete(s.items, id)
	if !s.now().Before(c.expires) {
		return passkeyCeremony{}, false
	}
	return *c, true
}

// prune drops expired ceremonies and taken ids from the front of order, and
// compacts order when taken ids pile up behind a live one.
func (s *ceremonyStore) prune(now time.Time) {
	for len(s.order) > 0 {
		c, ok := s.items[s.order[0]]
		if ok && now.Before(c.expires) {
			break
		}
		delete(s.items, s.order[0])
		s.order = s.order[1:]
	}
	if len(s.order) > 2*maxPasskeyCeremonies {
		kept := make([]string, 0, len(s.items))
		for _, id := range s.order {
			if _, ok := s.items[id]; ok {
				kept = append(kept, id)
			}
		}
		s.order = kept
	}
}
