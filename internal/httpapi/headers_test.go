package httpapi_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// Every answer carries the headers, whoever writes it: the web app's files,
// a route, and each layer that refuses a request before a route sees it.
func TestEveryAnswerCarriesTheSecurityHeaders(t *testing.T) {
	server := newTestServer(t)
	anonymous := func(method, path string, headers map[string]string) *http.Response {
		request := httptest.NewRequest(method, "http://relist-panel.test"+path, strings.NewReader(`{}`))
		for k, v := range headers {
			request.Header.Set(k, v)
		}
		return server.serve(request)
	}
	answers := map[string]*http.Response{
		"no session":     anonymous(http.MethodGet, "/api/projects", nil),
		"a failed login": anonymous(http.MethodPost, "/api/auth/login", nil),
		"health":         anonymous(http.MethodGet, "/healthz", nil),
	}
	setupAndLogin(t, server)
	answers["the shell"] = server.request(t, http.MethodGet, "/", nil)
	answers["a page"] = server.request(t, http.MethodGet, "/projects/1", nil)
	answers["a missing file"] = server.request(t, http.MethodGet, "/assets/none.js", nil)
	answers["a list"] = server.request(t, http.MethodGet, "/api/projects", nil)
	answers["a missing record"] = server.request(t, http.MethodGet, "/api/projects/999", nil)
	answers["a missing route"] = server.request(t, http.MethodGet, "/api/no-such-route", nil)
	answers["another origin"] = anonymous(http.MethodPost, "/api/projects", map[string]string{"Origin": "http://evil.example"})
	if got := answers["no session"].StatusCode; got != http.StatusUnauthorized {
		t.Fatalf("no session = %d, want 401", got)
	}
	if got := answers["another origin"].StatusCode; got != http.StatusForbidden {
		t.Fatalf("another origin = %d, want 403", got)
	}

	for name, response := range answers {
		response.Body.Close()
		for header, want := range map[string]string{
			"Content-Security-Policy": "frame-ancestors 'none'",
			"X-Frame-Options":         "DENY",
			"X-Content-Type-Options":  "nosniff",
			"Referrer-Policy":         "same-origin",
		} {
			if got := response.Header.Values(header); len(got) != 1 || got[0] != want {
				t.Errorf("%s (%d): %s = %q, want %q once", name, response.StatusCode, header, got, want)
			}
		}
	}
}
