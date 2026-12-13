package panelsettings

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"

	"relist-panel/internal/audit"
)

// The Audit log says which way the switch went, not only that it moved.
func TestPutPanelSettingsRecordsTheNewLook(t *testing.T) {
	mux := newMux(t)
	ctx, pending := audit.Begin(context.Background(), audit.Event{}, nil, nil)
	req := httptest.NewRequestWithContext(ctx, "PUT", "/api/panel-settings", strings.NewReader(`{"bootSplash":"relist-chan"}`))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != 200 {
		t.Fatalf("PUT = %d %s", rec.Code, rec.Body.String())
	}
	if got := pending.Event().Detail["bootSplash"]; got != BootSplashRelistChan {
		t.Fatalf("audit detail bootSplash = %v, want relist-chan", got)
	}
}
