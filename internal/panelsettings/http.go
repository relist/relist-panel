package panelsettings

import (
	"database/sql"
	"encoding/json"
	"errors"
	"log"
	"net/http"

	"relist-panel/internal/audit"
)

type Service struct{ store *Store }

func New(db *sql.DB) *Service { return &Service{store: NewStore(db)} }

// Store is the Service's store, for the auth status route to read the look.
func (s *Service) Store() *Store { return s.store }

// RegisterRoutes adds the Panel settings routes. authz keeps both admin-only.
func (s *Service) RegisterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/panel-settings", s.get)
	mux.HandleFunc("PUT /api/panel-settings", s.put)
}

type settings struct {
	BootSplash BootSplash `json:"bootSplash"`
}

func (s *Service) get(w http.ResponseWriter, r *http.Request) {
	v, err := s.store.BootSplash(r.Context())
	if err != nil {
		log.Printf("panelsettings: read: %v", err)
		writeError(w, http.StatusInternalServerError, "could not read Panel settings")
		return
	}
	writeJSON(w, http.StatusOK, settings{BootSplash: v})
}

func (s *Service) put(w http.ResponseWriter, r *http.Request) {
	var body settings
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if err := s.store.SetBootSplash(r.Context(), body.BootSplash); err != nil {
		if errors.Is(err, ErrInvalidBootSplash) {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		log.Printf("panelsettings: save: %v", err)
		writeError(w, http.StatusInternalServerError, "could not save Panel settings")
		return
	}
	audit.Detail(r.Context(), "bootSplash", body.BootSplash)
	s.get(w, r)
}

func writeError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]string{"error": message})
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}
