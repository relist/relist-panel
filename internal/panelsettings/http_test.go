package panelsettings

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func newMux(t *testing.T) *http.ServeMux {
	t.Helper()
	mux := http.NewServeMux()
	New(openDB(t)).RegisterRoutes(mux)
	return mux
}

func do(mux *http.ServeMux, method, body string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(method, "/api/panel-settings", strings.NewReader(body)))
	return rec
}

func TestGetPanelSettings(t *testing.T) {
	rec := do(newMux(t), "GET", "")
	if rec.Code != 200 || strings.TrimSpace(rec.Body.String()) != `{"bootSplash":"plain"}` {
		t.Fatalf("GET = %d %s", rec.Code, rec.Body.String())
	}
}

func TestPutPanelSettings(t *testing.T) {
	mux := newMux(t)
	rec := do(mux, "PUT", `{"bootSplash":"relist-chan"}`)
	if rec.Code != 200 || strings.TrimSpace(rec.Body.String()) != `{"bootSplash":"relist-chan"}` {
		t.Fatalf("PUT = %d %s", rec.Code, rec.Body.String())
	}
	if got := strings.TrimSpace(do(mux, "GET", "").Body.String()); got != `{"bootSplash":"relist-chan"}` {
		t.Fatalf("GET after PUT = %s", got)
	}
}

func TestPutPanelSettingsRejects(t *testing.T) {
	for _, body := range []string{`{"bootSplash":"anime"}`, `{}`, `not json`, `{"bootSplash":"plain","x":1}`} {
		mux := newMux(t)
		do(mux, "PUT", `{"bootSplash":"relist-chan"}`)
		if rec := do(mux, "PUT", body); rec.Code != 400 {
			t.Errorf("PUT %s = %d; want 400", body, rec.Code)
		}
		if got := strings.TrimSpace(do(mux, "GET", "").Body.String()); got != `{"bootSplash":"relist-chan"}` {
			t.Errorf("after PUT %s, GET = %s; want unchanged", body, got)
		}
	}
}
