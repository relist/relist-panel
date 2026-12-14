package auth

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"relist-panel/internal/audit"
	"relist-panel/internal/clientip"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/go-webauthn/webauthn/protocol"
	"github.com/go-webauthn/webauthn/webauthn"
)

// Passkeys (ADR-0055): a User signs in with any of their passkeys instead of
// an email, a password and a code. The Relying Party is the panel's own
// domain, RELIST_DOMAIN; on any other address the routes refuse and the
// frontend shows no passkey button.

const (
	passkeyRPName = "Relist Panel"
	// maxPasskeysPerUser caps one User's passkeys for one domain.
	maxPasskeysPerUser = 20
	maxPasskeyName     = 64
	// passkeyUserHandleBytes is the length of a User's random WebAuthn user.id.
	passkeyUserHandleBytes = 32

	passkeyNotRecognized = "passkey not recognized"
)

// WithPasskeys turns passkeys on for rpID, the panel's domain. An empty or
// invalid domain leaves them off.
func (s *Service) WithPasskeys(rpID string) *Service {
	rpID = strings.ToLower(strings.TrimSpace(rpID))
	if rpID == "" {
		return s
	}
	if err := protocol.ValidateRPID(rpID); err != nil {
		log.Printf("auth: passkeys are off: RELIST_DOMAIN %q is not a valid domain: %v", rpID, err)
		return s
	}
	s.rpID = rpID
	return s
}

func (s *Service) passkeysOn() bool { return s.rpID != "" }

// passkeyOrigin is the origin of the page asking, when that page is the
// panel's own domain over HTTPS (or plain HTTP on a .localhost domain, which
// browsers treat as secure). Any port is allowed: Traefik's HTTPS port is the
// operator's choice.
func (s *Service) passkeyOrigin(r *http.Request) (string, bool) {
	raw := r.Header.Get("Origin")
	if raw == "" {
		return "", false
	}
	u, err := url.Parse(raw)
	if err != nil || u.User != nil || (u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.Fragment != "" {
		return "", false
	}
	if strings.ToLower(u.Hostname()) != s.rpID {
		return "", false
	}
	switch strings.ToLower(u.Scheme) {
	case "https":
	case "http":
		if s.rpID != "localhost" && !strings.HasSuffix(s.rpID, ".localhost") {
			return "", false
		}
	default:
		return "", false
	}
	return strings.ToLower(u.Scheme) + "://" + strings.ToLower(u.Host), true
}

func (s *Service) writePasskeyOriginError(w http.ResponseWriter) {
	writeError(w, http.StatusBadRequest, fmt.Sprintf("passkeys work only at https://%s", s.rpID))
}

// relyingParty is the WebAuthn configuration for one ceremony, which accepts
// exactly the origin the ceremony began on.
func (s *Service) relyingParty(origin string) (*webauthn.WebAuthn, error) {
	return webauthn.New(&webauthn.Config{
		RPID:                  s.rpID,
		RPDisplayName:         passkeyRPName,
		RPOrigins:             []string{origin},
		AttestationPreference: protocol.PreferNoAttestation,
		AuthenticatorSelection: protocol.AuthenticatorSelection{
			ResidentKey:        protocol.ResidentKeyRequirementRequired,
			RequireResidentKey: protocol.ResidentKeyRequired(),
			UserVerification:   protocol.VerificationRequired,
		},
		Timeouts: webauthn.TimeoutsConfig{
			Login:        webauthn.TimeoutConfig{Timeout: passkeyCeremonyLifetime, TimeoutUVD: passkeyCeremonyLifetime},
			Registration: webauthn.TimeoutConfig{Timeout: passkeyCeremonyLifetime, TimeoutUVD: passkeyCeremonyLifetime},
		},
	})
}

// passkeyUser is a User as the WebAuthn library sees them.
type passkeyUser struct {
	email  string
	handle []byte
	creds  []webauthn.Credential
}

func (u *passkeyUser) WebAuthnID() []byte                         { return u.handle }
func (u *passkeyUser) WebAuthnName() string                       { return u.email }
func (u *passkeyUser) WebAuthnDisplayName() string                { return u.email }
func (u *passkeyUser) WebAuthnCredentials() []webauthn.Credential { return u.creds }

type passkeyRow struct {
	id             int64
	userID         int64
	rpID           string
	credentialID   []byte
	publicKey      []byte
	signCount      int64
	aaguid         []byte
	transports     string
	backupEligible bool
	backupState    bool
	name           string
	createdAt      int64
	lastUsedAt     sql.NullInt64
}

const passkeyColumns = "passkeys.id, passkeys.user_id, passkeys.rp_id, passkeys.credential_id, passkeys.public_key, passkeys.sign_count, passkeys.aaguid, passkeys.transports, passkeys.backup_eligible, passkeys.backup_state, passkeys.name, passkeys.created_at, passkeys.last_used_at"

func scanPasskey(row rowScanner) (passkeyRow, error) {
	var p passkeyRow
	err := row.Scan(&p.id, &p.userID, &p.rpID, &p.credentialID, &p.publicKey, &p.signCount, &p.aaguid, &p.transports,
		&p.backupEligible, &p.backupState, &p.name, &p.createdAt, &p.lastUsedAt)
	return p, err
}

// credential is the row as the library's stored credential. Every passkey
// was made with user verification, so UserVerified is always set.
func (p passkeyRow) credential() webauthn.Credential {
	var transports []protocol.AuthenticatorTransport
	_ = json.Unmarshal([]byte(p.transports), &transports)
	return webauthn.Credential{
		ID:        p.credentialID,
		PublicKey: p.publicKey,
		Transport: transports,
		Flags: webauthn.CredentialFlags{
			UserPresent:    true,
			UserVerified:   true,
			BackupEligible: p.backupEligible,
			BackupState:    p.backupState,
		},
		Authenticator: webauthn.Authenticator{AAGUID: p.aaguid, SignCount: uint32(p.signCount)},
	}
}

type passkeyView struct {
	ID         int64   `json:"id"`
	Name       string  `json:"name"`
	RPID       string  `json:"rpId"`
	Synced     bool    `json:"synced"`
	Usable     bool    `json:"usable"`
	CreatedAt  string  `json:"createdAt"`
	LastUsedAt *string `json:"lastUsedAt"`
}

func (s *Service) viewPasskey(p passkeyRow) passkeyView {
	view := passkeyView{
		ID:        p.id,
		Name:      p.name,
		RPID:      p.rpID,
		Synced:    p.backupState,
		Usable:    s.passkeysOn() && p.rpID == s.rpID,
		CreatedAt: formatTime(p.createdAt),
	}
	if p.lastUsedAt.Valid {
		at := formatTime(p.lastUsedAt.Int64)
		view.LastUsedAt = &at
	}
	return view
}

type queryer interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}

// userPasskeys lists userID's passkeys, oldest first; a non-empty rpID keeps
// only that domain's.
func userPasskeys(ctx context.Context, q queryer, userID int64, rpID string) ([]passkeyRow, error) {
	query := "SELECT " + passkeyColumns + " FROM passkeys WHERE user_id = ?"
	args := []any{userID}
	if rpID != "" {
		query += " AND rp_id = ?"
		args = append(args, rpID)
	}
	rows, err := q.QueryContext(ctx, query+" ORDER BY id", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var list []passkeyRow
	for rows.Next() {
		p, err := scanPasskey(rows)
		if err != nil {
			return nil, err
		}
		list = append(list, p)
	}
	return list, rows.Err()
}

func (s *Service) passkeyViews(ctx context.Context, userID int64) ([]passkeyView, error) {
	rows, err := userPasskeys(ctx, s.db, userID, "")
	if err != nil {
		return nil, err
	}
	views := make([]passkeyView, 0, len(rows))
	for _, p := range rows {
		views = append(views, s.viewPasskey(p))
	}
	return views, nil
}

// validatePasskeyName trims name; empty becomes fallback, and an empty
// fallback makes it an error.
func validatePasskeyName(name, fallback string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		name = fallback
	}
	if name == "" {
		return "", errors.New("name is required")
	}
	if utf8.RuneCountInString(name) > maxPasskeyName {
		return "", fmt.Errorf("name must be %d characters or fewer", maxPasskeyName)
	}
	if strings.IndexFunc(name, unicode.IsControl) >= 0 {
		return "", errors.New("name must not contain control characters")
	}
	return name, nil
}

func decodeJSONBody(w http.ResponseWriter, r *http.Request, into any) error {
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxRequestBody))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(into); err != nil {
		return errors.New("request must contain a valid JSON object")
	}
	var extra any
	if err := decoder.Decode(&extra); err != io.EOF {
		return errors.New("request must contain one JSON object")
	}
	return nil
}

// passkeyAnswer is the browser's answer to a passkey prompt.
type passkeyAnswer struct {
	CeremonyID string          `json:"ceremonyId"`
	Credential json.RawMessage `json:"credential"`
	Name       string          `json:"name,omitempty"`
}

// passkeyLoginOptions starts a passkey sign-in. It names no User and no
// credential: the browser offers every passkey it holds for the domain.
func (s *Service) passkeyLoginOptions(w http.ResponseWriter, r *http.Request) {
	if !s.passkeysOn() {
		writeError(w, http.StatusNotFound, "passkeys are off")
		return
	}
	origin, ok := s.passkeyOrigin(r)
	if !ok {
		s.writePasskeyOriginError(w)
		return
	}
	rp, err := s.relyingParty(origin)
	if err != nil {
		log.Printf("auth: passkey config: %v", err)
		writeError(w, http.StatusInternalServerError, "passkeys are temporarily unavailable")
		return
	}
	assertion, session, err := rp.BeginDiscoverableLogin(webauthn.WithUserVerification(protocol.VerificationRequired))
	if err != nil {
		log.Printf("auth: passkey login options: %v", err)
		writeError(w, http.StatusInternalServerError, "passkeys are temporarily unavailable")
		return
	}
	id, err := s.ceremonies.put(passkeyCeremony{kind: ceremonyLogin, session: *session, origin: origin})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "passkeys are temporarily unavailable")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ceremonyId": id, "publicKey": assertion.Response})
}

// passkeyLogin finishes a passkey sign-in. Every refusal has the same body,
// so it does not tell an unknown passkey from a disabled User. It asks for
// no TOTP code, since the passkey was unlocked on its device, and the
// sign-in lock does not apply: a passkey cannot be guessed, and its Owner
// must still get in while a script hammers their password.
func (s *Service) passkeyLogin(w http.ResponseWriter, r *http.Request) {
	if !s.passkeysOn() {
		writeError(w, http.StatusNotFound, "passkeys are off")
		return
	}
	if err := s.requireDatabase(); err != nil {
		writeError(w, http.StatusInternalServerError, "authentication is temporarily unavailable")
		return
	}
	var input passkeyAnswer
	if err := decodeJSONBody(w, r, &input); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	// The same serializer as the password sign-in: the counter check and its
	// update must not race another sign-in with the same passkey.
	s.loginMu.Lock()
	defer s.loginMu.Unlock()
	var event *audit.Event
	defer func() {
		if event == nil || (event.Outcome == audit.OutcomeDenied && !s.failedLogins.Allow(failedLoginKey(*event))) {
			return
		}
		s.recordAudit(r.Context(), *event)
	}()
	refuse := func(userID int64, actor, reason string) {
		event = passkeyLoginFailed(r, userID, actor, reason)
		writeError(w, http.StatusUnauthorized, passkeyNotRecognized)
	}

	ceremony, ok := s.ceremonies.take(input.CeremonyID)
	if !ok || ceremony.kind != ceremonyLogin {
		refuse(0, "unknown", "passkey_expired")
		return
	}
	parsed, err := protocol.ParseCredentialRequestResponseBytes(input.Credential)
	if err != nil {
		refuse(0, "unknown", "passkey_invalid")
		return
	}
	rp, err := s.relyingParty(ceremony.origin)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "authentication is temporarily unavailable")
		return
	}

	tx, err := s.db.BeginTx(r.Context(), nil)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "authentication is temporarily unavailable")
		return
	}
	defer tx.Rollback()

	var (
		found     *passkeyRow
		account   userRow
		lookupErr error
	)
	handler := func(rawID, userHandle []byte) (webauthn.User, error) {
		p, err := scanPasskey(tx.QueryRowContext(r.Context(), `
			SELECT `+passkeyColumns+`
			FROM passkeys JOIN users ON users.id = passkeys.user_id
			WHERE passkeys.credential_id = ? AND passkeys.rp_id = ? AND users.webauthn_user_handle = ?
		`, rawID, s.rpID, userHandle))
		if err != nil {
			lookupErr = err
			return nil, err
		}
		// An active User only: not disabled, and past their invite.
		a, err := s.findAdminByID(r.Context(), tx, p.userID)
		if err != nil {
			lookupErr = err
			return nil, err
		}
		found, account = &p, a
		return &passkeyUser{email: a.email, handle: userHandle, creds: []webauthn.Credential{p.credential()}}, nil
	}

	_, credential, err := rp.ValidatePasskeyLogin(handler, ceremony.session, parsed)
	if lookupErr != nil && !errors.Is(lookupErr, sql.ErrNoRows) {
		writeError(w, http.StatusInternalServerError, "authentication is temporarily unavailable")
		return
	}
	if found == nil {
		refuse(0, "unknown", "passkey_unknown")
		return
	}
	if err != nil {
		refuse(account.id, account.email, "passkey_invalid")
		return
	}
	if credential.Authenticator.CloneWarning {
		// The counter went backwards: another copy of this key may exist.
		refuse(account.id, account.email, "passkey_counter")
		return
	}

	if _, err := tx.ExecContext(r.Context(),
		"UPDATE passkeys SET sign_count = ?, backup_state = ?, last_used_at = ? WHERE id = ?",
		int64(credential.Authenticator.SignCount), credential.Flags.BackupState, s.now().UTC().Unix(), found.id,
	); err != nil {
		writeError(w, http.StatusInternalServerError, "authentication is temporarily unavailable")
		return
	}
	if s.completeLogin(w, r, tx, account, sql.NullInt64{}, sql.NullInt64{Int64: found.id, Valid: true}) {
		event = loginOK(r, account, map[string]any{"method": "passkey", "passkey": found.name, "passkeyId": found.id})
	}
}

func passkeyLoginFailed(r *http.Request, userID int64, actor, reason string) *audit.Event {
	return &audit.Event{Action: "auth.login_failed", Outcome: audit.OutcomeDenied, ActorUserID: userID, Actor: actor,
		Detail: map[string]any{"method": "passkey", "reason": reason}, IP: clientip.From(r)}
}

// passkeyReauth is the password (and code) adding a passkey asks for: a
// passkey outlives the session, so a stolen cookie alone must not plant one.
type passkeyReauth struct {
	Password string `json:"password"`
	Code     string `json:"code,omitempty"`
}

// passkeyRegisterOptions checks the User's password, and their code when
// two-factor is on, as two-factor setup does, then starts adding a passkey.
func (s *Service) passkeyRegisterOptions(w http.ResponseWriter, r *http.Request) {
	if !s.passkeysOn() {
		writeError(w, http.StatusNotFound, "passkeys are off")
		return
	}
	if err := s.requireDatabase(); err != nil {
		writeError(w, http.StatusInternalServerError, "authentication is temporarily unavailable")
		return
	}
	var input passkeyReauth
	if err := decodeJSONBody(w, r, &input); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	userID, sessionHash, err := s.currentSession(r)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	origin, ok := s.passkeyOrigin(r)
	if !ok {
		s.writePasskeyOriginError(w)
		return
	}
	rp, err := s.relyingParty(origin)
	if err != nil {
		log.Printf("auth: passkey config: %v", err)
		writeError(w, http.StatusInternalServerError, "passkeys are temporarily unavailable")
		return
	}

	tx, err := s.db.BeginTx(r.Context(), nil)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "authentication is temporarily unavailable")
		return
	}
	defer tx.Rollback()

	account, err := s.findAdminByID(r.Context(), tx, userID)
	if errors.Is(err, sql.ErrNoRows) {
		writeError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "authentication is temporarily unavailable")
		return
	}
	remaining, err := s.lockedFor(r.Context(), tx, userID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "authentication is temporarily unavailable")
		return
	}
	if remaining > 0 {
		writeLocked(w, remaining)
		return
	}
	failed := func(message string) {
		if err := s.recordFailure(r.Context(), tx, userID); err != nil {
			writeError(w, http.StatusInternalServerError, "authentication is temporarily unavailable")
			return
		}
		if err := tx.Commit(); err != nil {
			writeError(w, http.StatusInternalServerError, "authentication is temporarily unavailable")
			return
		}
		writeError(w, http.StatusUnauthorized, message)
	}
	if err := s.comparePassword([]byte(account.passwordHash), []byte(input.Password)); err != nil {
		failed("invalid password")
		return
	}
	if account.totpSecret.Valid {
		if strings.TrimSpace(input.Code) == "" {
			writeJSON(w, http.StatusUnauthorized, map[string]any{"error": "two-factor code required", "codeRequired": true})
			return
		}
		step, ok := verifyCode(account.totpSecret.String, input.Code, s.now().UTC(), account.totpLastStep)
		if !ok {
			failed("invalid code")
			return
		}
		if _, err := tx.ExecContext(r.Context(), "UPDATE users SET totp_last_step = ? WHERE id = ?", step, userID); err != nil {
			writeError(w, http.StatusInternalServerError, "authentication is temporarily unavailable")
			return
		}
	}

	existing, err := userPasskeys(r.Context(), tx, userID, s.rpID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "authentication is temporarily unavailable")
		return
	}
	if len(existing) >= maxPasskeysPerUser {
		writeError(w, http.StatusConflict, fmt.Sprintf("a User can have at most %d passkeys", maxPasskeysPerUser))
		return
	}
	handle, err := ensureUserHandle(r.Context(), tx, userID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "authentication is temporarily unavailable")
		return
	}
	if err := s.recordSuccess(r.Context(), tx, userID); err != nil {
		writeError(w, http.StatusInternalServerError, "authentication is temporarily unavailable")
		return
	}
	if err := tx.Commit(); err != nil {
		writeError(w, http.StatusInternalServerError, "authentication is temporarily unavailable")
		return
	}

	creds := make(webauthn.Credentials, 0, len(existing))
	for _, p := range existing {
		creds = append(creds, p.credential())
	}
	user := &passkeyUser{email: account.email, handle: handle, creds: creds}
	creation, session, err := rp.BeginRegistration(user, webauthn.WithExclusions(creds.CredentialDescriptors()))
	if err != nil {
		log.Printf("auth: passkey register options: %v", err)
		writeError(w, http.StatusInternalServerError, "passkeys are temporarily unavailable")
		return
	}
	id, err := s.ceremonies.put(passkeyCeremony{kind: ceremonyRegister, session: *session, origin: origin, userID: userID, sessionHash: sessionHash})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "passkeys are temporarily unavailable")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ceremonyId": id, "publicKey": creation.Response})
}

// ensureUserHandle answers userID's WebAuthn user.id, making it on first use.
func ensureUserHandle(ctx context.Context, tx *sql.Tx, userID int64) ([]byte, error) {
	var handle []byte
	if err := tx.QueryRowContext(ctx, "SELECT webauthn_user_handle FROM users WHERE id = ?", userID).Scan(&handle); err != nil {
		return nil, err
	}
	if len(handle) > 0 {
		return handle, nil
	}
	handle = make([]byte, passkeyUserHandleBytes)
	if _, err := rand.Read(handle); err != nil {
		return nil, err
	}
	if _, err := tx.ExecContext(ctx, "UPDATE users SET webauthn_user_handle = ? WHERE id = ?", handle, userID); err != nil {
		return nil, err
	}
	return handle, nil
}

// passkeyRegister verifies the new passkey and stores it.
func (s *Service) passkeyRegister(w http.ResponseWriter, r *http.Request) {
	if !s.passkeysOn() {
		writeError(w, http.StatusNotFound, "passkeys are off")
		return
	}
	if err := s.requireDatabase(); err != nil {
		writeError(w, http.StatusInternalServerError, "authentication is temporarily unavailable")
		return
	}
	var input passkeyAnswer
	if err := decodeJSONBody(w, r, &input); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	userID, sessionHash, err := s.currentSession(r)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	name, err := validatePasskeyName(input.Name, "Passkey")
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	ceremony, ok := s.ceremonies.take(input.CeremonyID)
	if !ok || ceremony.kind != ceremonyRegister || ceremony.userID != userID || ceremony.sessionHash != sessionHash {
		writeError(w, http.StatusBadRequest, "this passkey request has expired; start again")
		return
	}
	parsed, err := protocol.ParseCredentialCreationResponseBytes(input.Credential)
	if err != nil {
		writeError(w, http.StatusBadRequest, "the passkey could not be verified")
		return
	}
	rp, err := s.relyingParty(ceremony.origin)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "passkeys are temporarily unavailable")
		return
	}
	credential, err := rp.CreateCredential(&passkeyUser{handle: ceremony.session.UserID}, ceremony.session, parsed)
	if err != nil {
		writeError(w, http.StatusBadRequest, "the passkey could not be verified")
		return
	}
	transports, err := json.Marshal(credential.Transport)
	if err != nil || credential.Transport == nil {
		transports = []byte("[]")
	}

	tx, err := s.db.BeginTx(r.Context(), nil)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "authentication is temporarily unavailable")
		return
	}
	defer tx.Rollback()
	var count int
	if err := tx.QueryRowContext(r.Context(), "SELECT COUNT(*) FROM passkeys WHERE user_id = ? AND rp_id = ?", userID, s.rpID).Scan(&count); err != nil {
		writeError(w, http.StatusInternalServerError, "authentication is temporarily unavailable")
		return
	}
	if count >= maxPasskeysPerUser {
		writeError(w, http.StatusConflict, fmt.Sprintf("a User can have at most %d passkeys", maxPasskeysPerUser))
		return
	}
	now := s.now().UTC().Unix()
	result, err := tx.ExecContext(r.Context(), `
		INSERT INTO passkeys (user_id, rp_id, credential_id, public_key, sign_count, aaguid, transports, backup_eligible, backup_state, name, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`, userID, s.rpID, credential.ID, credential.PublicKey, int64(credential.Authenticator.SignCount), credential.Authenticator.AAGUID,
		string(transports), credential.Flags.BackupEligible, credential.Flags.BackupState, name, now)
	if err != nil {
		if isUniqueConstraint(err) {
			writeError(w, http.StatusConflict, "this passkey is already added")
			return
		}
		writeError(w, http.StatusInternalServerError, "authentication is temporarily unavailable")
		return
	}
	id, err := result.LastInsertId()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "authentication is temporarily unavailable")
		return
	}
	row, err := scanPasskey(tx.QueryRowContext(r.Context(), "SELECT "+passkeyColumns+" FROM passkeys WHERE id = ?", id))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "authentication is temporarily unavailable")
		return
	}
	if err := tx.Commit(); err != nil {
		writeError(w, http.StatusInternalServerError, "authentication is temporarily unavailable")
		return
	}
	audit.Target(r.Context(), name)
	audit.Detail(r.Context(), "passkeyId", id)
	writeJSON(w, http.StatusCreated, s.viewPasskey(row))
}

// ownPasskey reads the caller's passkey named by the path's {id}; another
// User's id is not found.
func (s *Service) ownPasskey(w http.ResponseWriter, r *http.Request) (int64, string, passkeyRow, bool) {
	userID, sessionHash, err := s.currentSession(r)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "authentication required")
		return 0, "", passkeyRow{}, false
	}
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id < 1 {
		writeError(w, http.StatusNotFound, "passkey not found")
		return 0, "", passkeyRow{}, false
	}
	row, err := scanPasskey(s.db.QueryRowContext(r.Context(), "SELECT "+passkeyColumns+" FROM passkeys WHERE id = ? AND user_id = ?", id, userID))
	if errors.Is(err, sql.ErrNoRows) {
		writeError(w, http.StatusNotFound, "passkey not found")
		return 0, "", passkeyRow{}, false
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "authentication is temporarily unavailable")
		return 0, "", passkeyRow{}, false
	}
	audit.Target(r.Context(), row.name)
	return userID, sessionHash, row, true
}

func (s *Service) renamePasskey(w http.ResponseWriter, r *http.Request) {
	if err := s.requireDatabase(); err != nil {
		writeError(w, http.StatusInternalServerError, "authentication is temporarily unavailable")
		return
	}
	var input struct {
		Name string `json:"name"`
	}
	if err := decodeJSONBody(w, r, &input); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	name, err := validatePasskeyName(input.Name, "")
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	userID, _, row, ok := s.ownPasskey(w, r)
	if !ok {
		return
	}
	if _, err := s.db.ExecContext(r.Context(), "UPDATE passkeys SET name = ? WHERE id = ? AND user_id = ?", name, row.id, userID); err != nil {
		writeError(w, http.StatusInternalServerError, "authentication is temporarily unavailable")
		return
	}
	audit.Detail(r.Context(), "passkeyId", row.id)
	audit.Detail(r.Context(), "name", name)
	row.name = name
	writeJSON(w, http.StatusOK, s.viewPasskey(row))
}

// deletePasskey removes the caller's passkey; the sessions it started end
// with it, through the foreign key, the caller's own included.
func (s *Service) deletePasskey(w http.ResponseWriter, r *http.Request) {
	if err := s.requireDatabase(); err != nil {
		writeError(w, http.StatusInternalServerError, "authentication is temporarily unavailable")
		return
	}
	userID, sessionHash, row, ok := s.ownPasskey(w, r)
	if !ok {
		return
	}
	var current sql.NullInt64
	if err := s.db.QueryRowContext(r.Context(), "SELECT passkey_id FROM sessions WHERE token_hash = ?", sessionHash).Scan(&current); err != nil && !errors.Is(err, sql.ErrNoRows) {
		writeError(w, http.StatusInternalServerError, "authentication is temporarily unavailable")
		return
	}
	result, err := s.db.ExecContext(r.Context(), "DELETE FROM passkeys WHERE id = ? AND user_id = ?", row.id, userID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "authentication is temporarily unavailable")
		return
	}
	if n, err := result.RowsAffected(); err != nil || n == 0 {
		writeError(w, http.StatusNotFound, "passkey not found")
		return
	}
	audit.Detail(r.Context(), "passkeyId", row.id)
	signedOut := current.Valid && current.Int64 == row.id
	if signedOut {
		clearSessionCookie(w, r)
	}
	writeJSON(w, http.StatusOK, map[string]any{"signedOut": signedOut})
}
