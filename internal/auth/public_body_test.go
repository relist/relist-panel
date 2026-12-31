package auth

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"relist-panel/internal/httpbody"
)

// connRecorder is a recorder with a connection whose read deadline it keeps.
type connRecorder struct {
	*httptest.ResponseRecorder
	deadline time.Time
	set      int
}

func (c *connRecorder) SetReadDeadline(t time.Time) error {
	c.deadline, c.set = t, c.set+1
	return nil
}

func (f *userFixture) post(path, session, body string) *connRecorder {
	request := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
	if session != "" {
		request.AddCookie(&http.Cookie{Name: SessionCookieName, Value: session})
	}
	w := &connRecorder{ResponseRecorder: httptest.NewRecorder()}
	f.handler.ServeHTTP(w, request)
	return w
}

// Whatever anyone can reach without a session takes in a small body, within a
// time limit.
func TestPublicRoutesBoundTheBody(t *testing.T) {
	f := newUserFixture(t)
	large := `{"email":"` + strings.Repeat("a", httpbody.PublicLimit) + `"}`
	for _, path := range []string{
		"/api/auth/login", "/api/auth/logout", "/api/auth/passkey/login/options", "/api/auth/passkey/login",
		"/api/invites/some-token", "/", "/projects/1",
	} {
		if w := f.post(path, "", large); w.Code != http.StatusRequestEntityTooLarge || w.deadline.IsZero() {
			t.Errorf("large body to %s = %d, deadline %v; want 413 with the deadline kept", path, w.Code, w.deadline)
		}
		// Once a small one is in, the deadline is gone.
		if w := f.post(path, "", `{}`); w.Code == http.StatusRequestEntityTooLarge || w.set != 2 || !w.deadline.IsZero() {
			t.Errorf("small body to %s = %d, %d deadlines, last %v", path, w.Code, w.set, w.deadline)
		}
	}
}

// The deadline the server puts on every request goes only for a signed-in
// User, whose upload may take long, and stays for anyone refused.
func TestOnlyASignedInUserLosesTheDeadline(t *testing.T) {
	f := newUserFixture(t)
	session := f.addSession(t, OwnerID, "owner-session")
	body := `{"email":"` + strings.Repeat("a", httpbody.PublicLimit) + `"}`
	if w := f.post("/api/users", session, body); w.Code == http.StatusRequestEntityTooLarge || w.set != 1 || !w.deadline.IsZero() {
		t.Errorf("signed in = %d, %d deadlines, last %v; want it lifted", w.Code, w.set, w.deadline)
	}
	if w := f.post("/api/users", "", body); w.Code != http.StatusUnauthorized || w.set != 0 {
		t.Errorf("no session = %d, %d deadlines; want 401 and the one it came with", w.Code, w.set)
	}
}
