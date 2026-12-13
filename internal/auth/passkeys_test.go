package auth

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/go-webauthn/webauthn/protocol"
	"github.com/go-webauthn/webauthn/protocol/webauthncbor"
	"github.com/go-webauthn/webauthn/protocol/webauthncose"
)

const (
	testRPID   = "panel.example.com"
	testOrigin = "https://panel.example.com"
)

// softKey is a passkey held in memory: an ES256 key the test signs with, the
// way a phone or a security key would.
type softKey struct {
	t          *testing.T
	key        *ecdsa.PrivateKey
	id         []byte
	userHandle []byte
	signCount  uint32
	// rpID and origin are what the key signs for; tests change them to fake
	// another site.
	rpID   string
	origin string
	// flags are set on every answer; clear FlagUserVerified to skip the PIN.
	flags protocol.AuthenticatorFlags
}

func newSoftKey(t *testing.T) *softKey {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	id := make([]byte, 16)
	if _, err := rand.Read(id); err != nil {
		t.Fatal(err)
	}
	return &softKey{t: t, key: key, id: id, rpID: testRPID, origin: testOrigin,
		flags: protocol.FlagUserPresent | protocol.FlagUserVerified}
}

func b64(data []byte) string { return base64.RawURLEncoding.EncodeToString(data) }

func (k *softKey) authData(flags protocol.AuthenticatorFlags, attested []byte) []byte {
	hash := sha256.Sum256([]byte(k.rpID))
	data := append([]byte{}, hash[:]...)
	data = append(data, byte(flags))
	data = binary.BigEndian.AppendUint32(data, k.signCount)
	return append(data, attested...)
}

func (k *softKey) clientData(kind, challenge string) []byte {
	data, err := json.Marshal(map[string]any{"type": kind, "challenge": challenge, "origin": k.origin, "crossOrigin": false})
	if err != nil {
		k.t.Fatal(err)
	}
	return data
}

// create answers registration options the way navigator.credentials.create
// would, with "none" attestation.
func (k *softKey) create(options map[string]any) json.RawMessage {
	k.t.Helper()
	publicKey := options["publicKey"].(map[string]any)
	challenge := publicKey["challenge"].(string)
	handle, err := base64.RawURLEncoding.DecodeString(publicKey["user"].(map[string]any)["id"].(string))
	if err != nil {
		k.t.Fatal(err)
	}
	k.userHandle = handle

	cose, err := webauthncbor.Marshal(map[int64]any{
		1:  int64(webauthncose.EllipticKey),
		3:  int64(webauthncose.AlgES256),
		-1: int64(webauthncose.P256),
		-2: k.key.X.FillBytes(make([]byte, 32)),
		-3: k.key.Y.FillBytes(make([]byte, 32)),
	})
	if err != nil {
		k.t.Fatal(err)
	}
	attested := make([]byte, 16)
	attested = binary.BigEndian.AppendUint16(attested, uint16(len(k.id)))
	attested = append(attested, k.id...)
	attested = append(attested, cose...)
	attestation, err := webauthncbor.Marshal(map[string]any{
		"fmt":      "none",
		"attStmt":  map[string]any{},
		"authData": k.authData(k.flags|protocol.FlagAttestedCredentialData, attested),
	})
	if err != nil {
		k.t.Fatal(err)
	}
	body, _ := json.Marshal(map[string]any{
		"id": b64(k.id), "rawId": b64(k.id), "type": "public-key",
		"response": map[string]any{
			"attestationObject": b64(attestation),
			"clientDataJSON":    b64(k.clientData("webauthn.create", challenge)),
			"transports":        []string{"internal"},
		},
	})
	return body
}

// get answers sign-in options the way navigator.credentials.get would.
func (k *softKey) get(options map[string]any) json.RawMessage {
	k.t.Helper()
	challenge := options["publicKey"].(map[string]any)["challenge"].(string)
	k.signCount++
	authData := k.authData(k.flags, nil)
	clientData := k.clientData("webauthn.get", challenge)
	clientHash := sha256.Sum256(clientData)
	digest := sha256.Sum256(append(append([]byte{}, authData...), clientHash[:]...))
	sig, err := ecdsa.SignASN1(rand.Reader, k.key, digest[:])
	if err != nil {
		k.t.Fatal(err)
	}
	body, _ := json.Marshal(map[string]any{
		"id": b64(k.id), "rawId": b64(k.id), "type": "public-key",
		"response": map[string]any{
			"authenticatorData": b64(authData),
			"clientDataJSON":    b64(clientData),
			"signature":         b64(sig),
			"userHandle":        b64(k.userHandle),
		},
	})
	return body
}

func newPasskeyFixture(t *testing.T) *userFixture {
	t.Helper()
	f := newUserFixture(t)
	f.service.WithPasskeys(testRPID)
	return f
}

// send is f.do with the Origin header a browser sets on the panel's page.
func (f *userFixture) send(method, path, token, origin string, body any) *httptest.ResponseRecorder {
	var reader *bytes.Reader
	if body != nil {
		encoded, _ := json.Marshal(body)
		reader = bytes.NewReader(encoded)
	} else {
		reader = bytes.NewReader(nil)
	}
	request := httptest.NewRequest(method, path, reader)
	if origin != "" {
		request.Header.Set("Origin", origin)
	}
	if token != "" {
		request.AddCookie(&http.Cookie{Name: SessionCookieName, Value: token})
	}
	recorder := httptest.NewRecorder()
	f.handler.ServeHTTP(recorder, request)
	return recorder
}

func expectStatus(t *testing.T, response *httptest.ResponseRecorder, want int) map[string]any {
	t.Helper()
	if response.Code != want {
		t.Fatalf("status = %d %s, want %d", response.Code, response.Body.String(), want)
	}
	if response.Body.Len() == 0 {
		return nil
	}
	return decodeBody(t, response)
}

// addPasskey registers key for the User signed in with token and answers the
// new passkey's view.
func (f *userFixture) addPasskey(t *testing.T, token string, key *softKey, name string) map[string]any {
	t.Helper()
	options := expectStatus(t, f.send(http.MethodPost, "/api/auth/passkeys/options", token, testOrigin,
		map[string]string{"password": userPassword}), http.StatusOK)
	return expectStatus(t, f.send(http.MethodPost, "/api/auth/passkeys", token, testOrigin, map[string]any{
		"ceremonyId": options["ceremonyId"], "credential": key.create(options), "name": name,
	}), http.StatusCreated)
}

// passkeySignIn runs a whole passkey sign-in with key.
func (f *userFixture) passkeySignIn(t *testing.T, key *softKey) *httptest.ResponseRecorder {
	t.Helper()
	options := expectStatus(t, f.send(http.MethodPost, "/api/auth/passkey/login/options", "", testOrigin, nil), http.StatusOK)
	return f.send(http.MethodPost, "/api/auth/passkey/login", "", testOrigin, map[string]any{
		"ceremonyId": options["ceremonyId"], "credential": key.get(options),
	})
}

func expectNotRecognized(t *testing.T, response *httptest.ResponseRecorder) {
	t.Helper()
	body := expectStatus(t, response, http.StatusUnauthorized)
	if body["error"] != passkeyNotRecognized {
		t.Fatalf("error = %v, want %q", body["error"], passkeyNotRecognized)
	}
}

func lastLoginFailedReason(t *testing.T, f *userFixture) string {
	t.Helper()
	var detail string
	if err := f.db.QueryRow("SELECT detail FROM audit_events WHERE action = 'auth.login_failed' ORDER BY id DESC LIMIT 1").Scan(&detail); err != nil {
		t.Fatal(err)
	}
	var parsed map[string]any
	if err := json.Unmarshal([]byte(detail), &parsed); err != nil {
		t.Fatal(err)
	}
	return fmt.Sprint(parsed["reason"])
}

func TestPasskeyRegistersAndSignsIn(t *testing.T) {
	f := newPasskeyFixture(t)
	token := f.signIn(t)
	key := newSoftKey(t)

	view := f.addPasskey(t, token, key, "  My phone  ")
	if view["name"] != "My phone" || view["usable"] != true || view["rpId"] != testRPID || view["lastUsedAt"] != nil {
		t.Fatalf("view = %v", view)
	}
	var handle []byte
	if err := f.db.QueryRow("SELECT webauthn_user_handle FROM users WHERE id = 1").Scan(&handle); err != nil || len(handle) != 32 {
		t.Fatalf("user handle = %x, %v; want 32 random bytes", handle, err)
	}

	response := f.passkeySignIn(t, key)
	body := expectStatus(t, response, http.StatusOK)
	if body["authenticated"] != true || body["email"] != "admin@example.com" {
		t.Fatalf("sign-in body = %v", body)
	}
	newToken := sessionCookie(t, response)
	if n := f.count(t, "SELECT COUNT(*) FROM sessions WHERE token_hash = ? AND passkey_id = ?", HashSessionToken(newToken), view["id"]); n != 1 {
		t.Fatal("the session does not name the passkey that started it")
	}
	if n := f.count(t, "SELECT COUNT(*) FROM passkeys WHERE sign_count = 1 AND last_used_at = ?", f.now.Unix()); n != 1 {
		t.Fatal("the counter and last use were not stored")
	}

	var detail string
	if err := f.db.QueryRow("SELECT detail FROM audit_events WHERE action = 'auth.login' ORDER BY id DESC LIMIT 1").Scan(&detail); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(detail, `"method":"passkey"`) || !strings.Contains(detail, `"passkey":"My phone"`) {
		t.Fatalf("login detail = %s", detail)
	}

	account := expectStatus(t, f.send(http.MethodGet, "/api/auth/account", newToken, "", nil), http.StatusOK)
	passkeys := account["passkeys"].([]any)
	if len(passkeys) != 1 || passkeys[0].(map[string]any)["lastUsedAt"] == nil {
		t.Fatalf("account passkeys = %v", passkeys)
	}
}

func TestPasswordSignInRecordsItsMethod(t *testing.T) {
	f := newPasskeyFixture(t)
	f.signIn(t)
	var detail string
	if err := f.db.QueryRow("SELECT detail FROM audit_events WHERE action = 'auth.login'").Scan(&detail); err != nil {
		t.Fatal(err)
	}
	if detail != `{"method":"password"}` {
		t.Fatalf("detail = %s", detail)
	}
}

func TestPasskeySignInSkipsTwoFactorAndTheLock(t *testing.T) {
	f := newPasskeyFixture(t)
	token := f.signIn(t)
	key := newSoftKey(t)
	f.addPasskey(t, token, key, "Phone")

	secret := testSecret(t)
	if _, err := f.db.Exec("UPDATE users SET totp_secret = ?, failed_attempts = 5, locked_until = ? WHERE id = 1",
		secret, f.now.Add(time.Minute).Unix()); err != nil {
		t.Fatal(err)
	}
	if response := f.login("admin@example.com", userPassword); response.Code != http.StatusTooManyRequests {
		t.Fatalf("password sign-in while locked = %d, want 429", response.Code)
	}

	expectStatus(t, f.passkeySignIn(t, key), http.StatusOK)
	// The lock itself runs out on its own; the counter starts again.
	if n := f.count(t, "SELECT COUNT(*) FROM users WHERE id = 1 AND failed_attempts = 0"); n != 1 {
		t.Fatal("a passkey sign-in did not clear the failure counter")
	}
}

func TestPasskeySignInRefusals(t *testing.T) {
	cases := []struct {
		name   string
		reason string
		break_ func(f *userFixture, key *softKey)
	}{
		{"user verification missing", "passkey_invalid", func(_ *userFixture, key *softKey) {
			key.flags = protocol.FlagUserPresent
		}},
		{"another origin", "passkey_invalid", func(_ *userFixture, key *softKey) {
			key.origin = "https://evil.example.com"
		}},
		{"another relying party", "passkey_invalid", func(_ *userFixture, key *softKey) {
			key.rpID = "evil.example.com"
		}},
		{"bad signature", "passkey_invalid", func(t *userFixture, key *softKey) {
			other, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
			key.key = other
		}},
		{"counter going backwards", "passkey_counter", func(f *userFixture, _ *softKey) {
			if _, err := f.db.Exec("UPDATE passkeys SET sign_count = 50"); err != nil {
				panic(err)
			}
		}},
		{"disabled user", "passkey_unknown", func(f *userFixture, _ *softKey) {
			if _, err := f.db.Exec("UPDATE users SET disabled_at = 1 WHERE id = 2"); err != nil {
				panic(err)
			}
		}},
		{"unknown credential", "passkey_unknown", func(_ *userFixture, key *softKey) {
			key.id = []byte("not-a-registered-credential")
		}},
		{"passkey of another domain", "passkey_unknown", func(f *userFixture, _ *softKey) {
			if _, err := f.db.Exec("UPDATE passkeys SET rp_id = 'old.example.com'"); err != nil {
				panic(err)
			}
		}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := newPasskeyFixture(t)
			f.addUser(t, 2, "bob@example.com", false, false)
			token := sessionCookie(t, f.login("bob@example.com", userPassword))
			key := newSoftKey(t)
			f.addPasskey(t, token, key, "Phone")
			key.signCount = 10

			tc.break_(f, key)
			expectNotRecognized(t, f.passkeySignIn(t, key))
			if got := lastLoginFailedReason(t, f); got != tc.reason {
				t.Fatalf("reason = %q, want %q", got, tc.reason)
			}
			if n := f.count(t, "SELECT COUNT(*) FROM users WHERE id = 2 AND failed_attempts = 0"); n != 1 {
				t.Fatal("a failed passkey counted toward the lock")
			}
		})
	}
}

func TestPasskeyCeremonyIsSingleUseAndExpires(t *testing.T) {
	f := newPasskeyFixture(t)
	key := newSoftKey(t)
	f.addPasskey(t, f.signIn(t), key, "Phone")

	options := expectStatus(t, f.send(http.MethodPost, "/api/auth/passkey/login/options", "", testOrigin, nil), http.StatusOK)
	answer := map[string]any{"ceremonyId": options["ceremonyId"], "credential": key.get(options)}
	expectStatus(t, f.send(http.MethodPost, "/api/auth/passkey/login", "", testOrigin, answer), http.StatusOK)
	expectNotRecognized(t, f.send(http.MethodPost, "/api/auth/passkey/login", "", testOrigin, answer))
	if got := lastLoginFailedReason(t, f); got != "passkey_expired" {
		t.Fatalf("reused ceremony reason = %q", got)
	}

	options = expectStatus(t, f.send(http.MethodPost, "/api/auth/passkey/login/options", "", testOrigin, nil), http.StatusOK)
	f.now = f.now.Add(passkeyCeremonyLifetime)
	expectNotRecognized(t, f.send(http.MethodPost, "/api/auth/passkey/login", "", testOrigin,
		map[string]any{"ceremonyId": options["ceremonyId"], "credential": key.get(options)}))
}

func TestPasskeyOptionsNeedThePanelOrigin(t *testing.T) {
	f := newPasskeyFixture(t)
	for _, origin := range []string{"", "http://panel.example.com", "https://evil.example.com", "https://panel.example.com.evil.com", "null"} {
		response := f.send(http.MethodPost, "/api/auth/passkey/login/options", "", origin, nil)
		if response.Code != http.StatusBadRequest {
			t.Errorf("origin %q = %d, want 400", origin, response.Code)
		}
	}
	expectStatus(t, f.send(http.MethodPost, "/api/auth/passkey/login/options", "", "https://panel.example.com:8443", nil), http.StatusOK)

	local := newUserFixture(t)
	local.service.WithPasskeys("panel.localhost")
	expectStatus(t, local.send(http.MethodPost, "/api/auth/passkey/login/options", "", "http://panel.localhost:8080", nil), http.StatusOK)
}

func TestPasskeysOffWithoutADomain(t *testing.T) {
	f := newUserFixture(t)
	if _, ok := decodeBody(t, f.do(http.MethodGet, "/api/auth/status", "", nil))["passkeyRpId"]; ok {
		t.Fatal("status names a passkey domain while passkeys are off")
	}
	expectStatus(t, f.send(http.MethodPost, "/api/auth/passkey/login/options", "", testOrigin, nil), http.StatusNotFound)

	on := newPasskeyFixture(t)
	if got := decodeBody(t, on.do(http.MethodGet, "/api/auth/status", "", nil))["passkeyRpId"]; got != testRPID {
		t.Fatalf("passkeyRpId = %v", got)
	}
}

func TestAddingAPasskeyAsksForThePassword(t *testing.T) {
	f := newPasskeyFixture(t)
	token := f.signIn(t)

	body := expectStatus(t, f.send(http.MethodPost, "/api/auth/passkeys/options", token, testOrigin,
		map[string]string{"password": "wrong password"}), http.StatusUnauthorized)
	if body["error"] != "invalid password" {
		t.Fatalf("error = %v", body["error"])
	}
	if n := f.count(t, "SELECT COUNT(*) FROM users WHERE id = 1 AND failed_attempts = 1"); n != 1 {
		t.Fatal("a wrong password did not count as a failure")
	}

	secret := testSecret(t)
	if _, err := f.db.Exec("UPDATE users SET totp_secret = ? WHERE id = 1", secret); err != nil {
		t.Fatal(err)
	}
	body = expectStatus(t, f.send(http.MethodPost, "/api/auth/passkeys/options", token, testOrigin,
		map[string]string{"password": userPassword}), http.StatusUnauthorized)
	if body["codeRequired"] != true {
		t.Fatalf("body = %v, want codeRequired", body)
	}
	expectStatus(t, f.send(http.MethodPost, "/api/auth/passkeys/options", token, testOrigin,
		map[string]string{"password": userPassword, "code": "000000"}), http.StatusUnauthorized)
	expectStatus(t, f.send(http.MethodPost, "/api/auth/passkeys/options", token, testOrigin,
		map[string]string{"password": userPassword, "code": codeAt(t, secret, f.now)}), http.StatusOK)
	if n := f.count(t, "SELECT COUNT(*) FROM users WHERE id = 1 AND failed_attempts = 0 AND totp_last_step IS NOT NULL"); n != 1 {
		t.Fatal("a good password and code did not clear the counter and record the step")
	}
}

func TestRegistrationIsBoundToItsSession(t *testing.T) {
	f := newPasskeyFixture(t)
	first := f.signIn(t)
	second := f.signIn(t)
	key := newSoftKey(t)

	options := expectStatus(t, f.send(http.MethodPost, "/api/auth/passkeys/options", first, testOrigin,
		map[string]string{"password": userPassword}), http.StatusOK)
	expectStatus(t, f.send(http.MethodPost, "/api/auth/passkeys", second, testOrigin, map[string]any{
		"ceremonyId": options["ceremonyId"], "credential": key.create(options), "name": "Phone",
	}), http.StatusBadRequest)
	if n := f.count(t, "SELECT COUNT(*) FROM passkeys"); n != 0 {
		t.Fatal("another session finished the registration")
	}
}

func TestRegisteringTheSameKeyTwiceAndTheLimit(t *testing.T) {
	f := newPasskeyFixture(t)
	token := f.signIn(t)
	key := newSoftKey(t)
	f.addPasskey(t, token, key, "Phone")

	options := expectStatus(t, f.send(http.MethodPost, "/api/auth/passkeys/options", token, testOrigin,
		map[string]string{"password": userPassword}), http.StatusOK)
	excluded := options["publicKey"].(map[string]any)["excludeCredentials"].([]any)
	if len(excluded) != 1 || excluded[0].(map[string]any)["id"] != b64(key.id) {
		t.Fatalf("excludeCredentials = %v", excluded)
	}
	expectStatus(t, f.send(http.MethodPost, "/api/auth/passkeys", token, testOrigin, map[string]any{
		"ceremonyId": options["ceremonyId"], "credential": key.create(options), "name": "Again",
	}), http.StatusConflict)

	for i := 2; i <= maxPasskeysPerUser; i++ {
		f.addPasskey(t, token, newSoftKey(t), fmt.Sprintf("Key %d", i))
	}
	body := expectStatus(t, f.send(http.MethodPost, "/api/auth/passkeys/options", token, testOrigin,
		map[string]string{"password": userPassword}), http.StatusConflict)
	if !strings.Contains(fmt.Sprint(body["error"]), "at most 20") {
		t.Fatalf("error = %v", body["error"])
	}
}

func TestRenameAndDeleteOnlyYourOwnPasskeys(t *testing.T) {
	f := newPasskeyFixture(t)
	f.addUser(t, 2, "bob@example.com", false, false)
	ownerToken := f.signIn(t)
	bobToken := sessionCookie(t, f.login("bob@example.com", userPassword))
	view := f.addPasskey(t, ownerToken, newSoftKey(t), "Phone")
	path := fmt.Sprintf("/api/auth/passkeys/%v", view["id"])

	expectStatus(t, f.send(http.MethodPatch, path, bobToken, "", map[string]string{"name": "Mine now"}), http.StatusNotFound)
	expectStatus(t, f.send(http.MethodDelete, path, bobToken, "", nil), http.StatusNotFound)
	expectStatus(t, f.send(http.MethodPatch, path, ownerToken, "", map[string]string{"name": "   "}), http.StatusBadRequest)
	expectStatus(t, f.send(http.MethodPatch, path, ownerToken, "", map[string]string{"name": strings.Repeat("x", 65)}), http.StatusBadRequest)

	renamed := expectStatus(t, f.send(http.MethodPatch, path, ownerToken, "", map[string]string{"name": "Work phone"}), http.StatusOK)
	if renamed["name"] != "Work phone" {
		t.Fatalf("renamed = %v", renamed)
	}
	deleted := expectStatus(t, f.send(http.MethodDelete, path, ownerToken, "", nil), http.StatusOK)
	if deleted["signedOut"] != false {
		t.Fatalf("deleting a passkey that did not sign this session in signed it out: %v", deleted)
	}
}

func TestDeletingAPasskeyEndsTheSessionsItStarted(t *testing.T) {
	f := newPasskeyFixture(t)
	passwordToken := f.signIn(t)
	key := newSoftKey(t)
	view := f.addPasskey(t, passwordToken, key, "Phone")
	passkeyToken := sessionCookie(t, expectStatusRecorder(t, f.passkeySignIn(t, key), http.StatusOK))
	otherPasskeyToken := sessionCookie(t, expectStatusRecorder(t, f.passkeySignIn(t, key), http.StatusOK))

	response := f.send(http.MethodDelete, fmt.Sprintf("/api/auth/passkeys/%v", view["id"]), passkeyToken, "", nil)
	if body := expectStatus(t, response, http.StatusOK); body["signedOut"] != true {
		t.Fatalf("body = %v, want signedOut", body)
	}
	for _, token := range []string{passkeyToken, otherPasskeyToken} {
		if f.send(http.MethodGet, "/api/whoami", token, "", nil).Code != http.StatusUnauthorized {
			t.Fatal("a session the passkey started is still live")
		}
	}
	if f.send(http.MethodGet, "/api/whoami", passwordToken, "", nil).Code != http.StatusOK {
		t.Fatal("the password session ended too")
	}
}

func expectStatusRecorder(t *testing.T, response *httptest.ResponseRecorder, want int) *httptest.ResponseRecorder {
	t.Helper()
	expectStatus(t, response, want)
	return response
}

func TestResetsRemovePasskeys(t *testing.T) {
	f := newPasskeyFixture(t)
	f.addUser(t, 2, "bob@example.com", false, false)
	bobToken := sessionCookie(t, f.login("bob@example.com", userPassword))
	key := newSoftKey(t)
	f.addPasskey(t, bobToken, key, "Phone")
	f.addPasskey(t, f.signIn(t), newSoftKey(t), "Owner phone")

	users := decodeBody(t, f.serveAs(t, owner, http.MethodGet, "/api/users/2", nil))
	if users["passkeyCount"] != float64(1) {
		t.Fatalf("passkeyCount = %v", users["passkeyCount"])
	}

	link := decodeBody(t, f.serveAs(t, owner, http.MethodPost, "/api/users/2/reset", nil))
	expectStatus(t, f.do(http.MethodPost, "/api/invites/"+link["token"].(string), "", map[string]string{"password": newPassword}), http.StatusOK)
	if n := f.count(t, "SELECT COUNT(*) FROM passkeys WHERE user_id = 2"); n != 0 {
		t.Fatal("a reset link left the passkeys")
	}
	expectNotRecognized(t, f.passkeySignIn(t, key))

	result, err := ResetTwoFactor(context.Background(), f.db, "admin@example.com")
	if err != nil || result.PasskeysRemoved != 1 {
		t.Fatalf("ResetTwoFactor = %+v, %v; want 1 passkey removed", result, err)
	}
	if n := f.count(t, "SELECT COUNT(*) FROM passkeys"); n != 0 {
		t.Fatal("reset-2fa left the passkeys")
	}
}

func TestPasskeyOfAnotherDomainIsListedAsUnusable(t *testing.T) {
	f := newPasskeyFixture(t)
	token := f.signIn(t)
	f.addPasskey(t, token, newSoftKey(t), "Phone")
	if _, err := f.db.Exec("UPDATE passkeys SET rp_id = 'old.example.com'"); err != nil {
		t.Fatal(err)
	}
	passkeys := decodeBody(t, f.send(http.MethodGet, "/api/auth/account", token, "", nil))["passkeys"].([]any)
	if p := passkeys[0].(map[string]any); p["usable"] != false || p["rpId"] != "old.example.com" {
		t.Fatalf("passkey = %v", p)
	}
	// It no longer counts toward this domain's limit nor its exclusions.
	options := expectStatus(t, f.send(http.MethodPost, "/api/auth/passkeys/options", token, testOrigin,
		map[string]string{"password": userPassword}), http.StatusOK)
	if excluded, _ := options["publicKey"].(map[string]any)["excludeCredentials"].([]any); len(excluded) != 0 {
		t.Fatalf("excludeCredentials = %v", excluded)
	}
}

func TestCeremonyStoreDropsTheOldestPastItsCap(t *testing.T) {
	now := time.Unix(1_800_000_000, 0)
	store := newCeremonyStore(func() time.Time { return now })
	first, err := store.put(passkeyCeremony{kind: ceremonyLogin})
	if err != nil {
		t.Fatal(err)
	}
	for range maxPasskeyCeremonies {
		if _, err := store.put(passkeyCeremony{kind: ceremonyLogin}); err != nil {
			t.Fatal(err)
		}
	}
	if len(store.items) != maxPasskeyCeremonies {
		t.Fatalf("items = %d", len(store.items))
	}
	if _, ok := store.take(first); ok {
		t.Fatal("the oldest ceremony survived past the cap")
	}
}
