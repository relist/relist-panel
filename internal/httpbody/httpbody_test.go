package httpbody

import (
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// deadlines records what is set on the connection.
type deadlines struct {
	*httptest.ResponseRecorder
	set []time.Time
}

func (d *deadlines) SetReadDeadline(t time.Time) error {
	d.set = append(d.set, t)
	return nil
}

func TestReadLeavesTheBodyForTheHandler(t *testing.T) {
	for _, chunked := range []bool{false, true} {
		w := &deadlines{ResponseRecorder: httptest.NewRecorder()}
		r := httptest.NewRequest(http.MethodPost, "/", strings.NewReader("0123456789"))
		if chunked {
			r.ContentLength = -1
		}
		if err := Read(w, r, 10); err != nil {
			t.Fatalf("Read = %v", err)
		}
		if got, _ := io.ReadAll(r.Body); string(got) != "0123456789" {
			t.Fatalf("body = %q", got)
		}
		if len(w.set) != 2 || time.Until(w.set[0]) > Wait || !w.set[1].IsZero() {
			t.Fatalf("deadlines = %v, want one within %v and then none", w.set, Wait)
		}
	}
}

func TestReadRefusesALargeBody(t *testing.T) {
	for _, chunked := range []bool{false, true} {
		w := &deadlines{ResponseRecorder: httptest.NewRecorder()}
		r := httptest.NewRequest(http.MethodPost, "/", strings.NewReader("0123456789x"))
		if chunked {
			r.ContentLength = -1
		}
		if err := Read(w, r, 10); err == nil || err.Status != http.StatusRequestEntityTooLarge {
			t.Fatalf("Read = %v, want 413", err)
		}
		if len(w.set) != 1 || w.set[0].IsZero() {
			t.Fatalf("deadlines = %v, want the deadline kept", w.set)
		}
	}
}

// A request without a body touches nothing: a deadline on it would end a
// long answer.
func TestReadIgnoresARequestWithoutABody(t *testing.T) {
	w := &deadlines{ResponseRecorder: httptest.NewRecorder()}
	if err := Read(w, httptest.NewRequest(http.MethodGet, "/", nil), 10); err != nil || len(w.set) != 0 {
		t.Fatalf("Read = %v, deadlines = %v", err, w.set)
	}
}

// send opens a connection, writes request and reports what comes back and
// how long the server kept the connection.
func send(t *testing.T, server *httptest.Server, request string) (answer string, held time.Duration) {
	t.Helper()
	conn, err := net.Dial("tcp", server.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	start := time.Now()
	if _, err := io.WriteString(conn, request); err != nil {
		t.Fatal(err)
	}
	conn.SetReadDeadline(time.Now().Add(10 * time.Second))
	raw, err := io.ReadAll(conn)
	if err != nil {
		t.Fatalf("the server still held the connection after %v (%v)", time.Since(start), err)
	}
	return string(raw), time.Since(start)
}

// Over a real connection: a sender that stops halfway is cut off, and still
// gets its answer.
func TestAStalledBodyIsCutOff(t *testing.T) {
	const wait = 300 * time.Millisecond
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := read(w, r, PublicLimit, wait); err != nil {
			w.WriteHeader(err.Status)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer server.Close()

	for name, body := range map[string]string{
		"declared length": "Content-Length: 1000\r\n\r\n{\"email\":",
		"chunked":         "Transfer-Encoding: chunked\r\n\r\n5\r\nabcde\r\n",
	} {
		answer, held := send(t, server, "POST / HTTP/1.1\r\nHost: x\r\n"+body)
		if !strings.HasPrefix(answer, "HTTP/1.1 408") {
			t.Errorf("%s: answer = %q, want 408", name, answer)
		}
		if held > 5*time.Second {
			t.Errorf("%s: held for %v", name, held)
		}
	}
}

// The deadline ends with the body: a handler that then takes longer than the
// wait keeps its request.
func TestASlowHandlerOutlivesTheDeadline(t *testing.T) {
	const wait = 100 * time.Millisecond
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := read(w, r, PublicLimit, wait); err != nil {
			w.WriteHeader(err.Status)
			return
		}
		select {
		case <-r.Context().Done():
			w.WriteHeader(http.StatusInternalServerError)
		case <-time.After(4 * wait):
			w.WriteHeader(http.StatusOK)
		}
	}))
	defer server.Close()
	for i := 0; i < 2; i++ { // the second reuses the connection
		response, err := server.Client().Post(server.URL, "application/json", strings.NewReader(`{}`))
		if err != nil {
			t.Fatal(err)
		}
		io.Copy(io.Discard, response.Body)
		response.Body.Close()
		if response.StatusCode != http.StatusOK {
			t.Fatalf("status = %d, want 200", response.StatusCode)
		}
	}
}
