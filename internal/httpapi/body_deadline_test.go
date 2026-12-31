package httpapi_test

import (
	"fmt"
	"io"
	"net"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// The server gives every request a short time to arrive (newServer's
// ReadTimeout), whatever refuses it: net/http reads the rest of a refused
// body before it sends the answer. Only a signed-in User is free of it, or an
// upload over a slow line would be cut.
func TestOnlyAKnownCallerMayTakeItsTimeToSend(t *testing.T) {
	const wait = 500 * time.Millisecond
	server := newMigrationServer(t)
	setupAndLogin(t, server)
	real := httptest.NewUnstartedServer(server.handler)
	real.Config.ReadTimeout = wait
	real.Start()
	defer real.Close()

	open := func(t *testing.T, head string) net.Conn {
		t.Helper()
		conn, err := net.Dial("tcp", real.Listener.Addr().String())
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { conn.Close() })
		conn.SetDeadline(time.Now().Add(10 * time.Second))
		if _, err := io.WriteString(conn, head); err != nil {
			t.Fatal(err)
		}
		return conn
	}

	for _, c := range []struct{ request, headers, want string }{
		{"POST /api/projects", "", "401"},
		{"POST /api/no-such-route", "", "401"},
		{"POST /api/auth/login", "Sec-Fetch-Site: cross-site\r\n", "403"},
		{"POST /", "Sec-Fetch-Site: cross-site\r\n", "403"},
		// The migration's paths skip the session check; not all have a route.
		{"POST /api/migration/start", "", "401"},
		{"GET /api/migration/claim", "", ""},
		{"POST /api/migration/items/1", "", ""},
		{"POST /api/migration/items/1/2/3", "", ""},
		// net/http answers these itself.
		{"OPTIONS *", "", ""},
		{"POST /api/projects", "Expect: something\r\n", "417"},
	} {
		t.Run(c.request+" "+strings.TrimSpace(c.headers), func(t *testing.T) {
			conn := open(t, c.request+" HTTP/1.1\r\nHost: x\r\n"+c.headers+"Content-Length: 1000\r\n\r\n{")
			answer, err := io.ReadAll(conn)
			if err != nil {
				t.Fatalf("the connection is still held: %v", err)
			}
			if !strings.HasPrefix(string(answer), "HTTP/1.1 "+c.want) {
				t.Errorf("answer = %.60q, want %s", answer, c.want)
			}
		})
	}

	cookies := ""
	for _, cookie := range server.cookies {
		cookies += fmt.Sprintf("Cookie: %s=%s\r\n", cookie.Name, cookie.Value)
	}
	for name, body := range map[string][3]string{
		"declared length": {"Content-Length: 15\r\n\r\n", `{"name":`, `"slow"}`},
		"chunked":         {"Transfer-Encoding: chunked\r\n\r\n", "8\r\n{\"name\":\r\n", "7\r\n\"late\"}\r\n0\r\n\r\n"},
	} {
		t.Run("signed in, "+name, func(t *testing.T) {
			conn := open(t, "POST /api/projects HTTP/1.1\r\nHost: x\r\nConnection: close\r\nContent-Type: application/json\r\n"+cookies+body[0]+body[1])
			time.Sleep(3 * wait)
			if _, err := io.WriteString(conn, body[2]); err != nil {
				t.Fatal(err)
			}
			if answer, err := io.ReadAll(conn); err != nil || !strings.HasPrefix(string(answer), "HTTP/1.1 201") {
				t.Errorf("answer = %.200q, %v; want 201", answer, err)
			}
		})
	}
}
