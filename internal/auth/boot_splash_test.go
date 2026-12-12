package auth

import (
	"context"
	"errors"
	"net/http"
	"testing"
)

func TestStatusReportsBootSplashWhenSignedIn(t *testing.T) {
	f := newUserFixture(t)
	f.service.WithBootSplash(func(context.Context) (string, error) { return "relist-chan", nil })
	body := decodeBody(t, f.do(http.MethodGet, "/api/auth/status", f.addSession(t, 1, "tok"), nil))
	if body["authenticated"] != true || body["bootSplash"] != "relist-chan" {
		t.Fatalf("status body = %v, want authenticated with bootSplash relist-chan", body)
	}
}

func TestStatusOmitsBootSplashWhenSignedOut(t *testing.T) {
	f := newUserFixture(t)
	f.service.WithBootSplash(func(context.Context) (string, error) { return "relist-chan", nil })
	body := decodeBody(t, f.do(http.MethodGet, "/api/auth/status", "", nil))
	if _, ok := body["bootSplash"]; ok || body["authenticated"] != false {
		t.Fatalf("status body = %v, want signed out without bootSplash", body)
	}
}

// A cosmetic setting must never lock anyone out of the panel.
func TestStatusSurvivesBootSplashError(t *testing.T) {
	f := newUserFixture(t)
	f.service.WithBootSplash(func(context.Context) (string, error) { return "", errors.New("db gone") })
	rec := f.do(http.MethodGet, "/api/auth/status", f.addSession(t, 1, "tok"), nil)
	body := decodeBody(t, rec)
	if _, ok := body["bootSplash"]; rec.Code != http.StatusOK || ok || body["authenticated"] != true {
		t.Fatalf("status = %d %v, want 200 authenticated without bootSplash", rec.Code, body)
	}
}
