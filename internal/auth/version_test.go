package auth

import (
	"context"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"relist-panel/internal/database"
)

// A caller without a session must not learn the build version: it would tell
// a scanner which known vulnerabilities the panel still has.
func TestStatusHidesTheBuildVersionWhenSignedOut(t *testing.T) {
	db, err := database.OpenAndMigrate(filepath.Join(t.TempDir(), "db.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	mux := http.NewServeMux()
	New(db).WithVersion("v1.2.3").RegisterRoutes(mux)

	recorder := httptest.NewRecorder()
	mux.ServeHTTP(recorder, httptest.NewRequestWithContext(context.Background(), http.MethodGet, "/api/auth/status", nil))
	if body := strings.TrimSpace(recorder.Body.String()); recorder.Code != http.StatusOK || body != `{"authenticated":false}` {
		t.Fatalf("status = %d %s, want 200 without a version", recorder.Code, body)
	}
}

func TestStatusReportsTheBuildVersionWhenSignedIn(t *testing.T) {
	f := newUserFixture(t)
	f.service.WithVersion("v1.2.3")
	token := sessionCookie(t, f.login("admin@example.com", userPassword))

	body := decodeBody(t, f.do(http.MethodGet, "/api/auth/status", token, nil))
	if body["authenticated"] != true || body["version"] != "v1.2.3" {
		t.Fatalf("status = %v, want version v1.2.3", body)
	}
}
