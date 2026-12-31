package main

import (
	"io"
	"net"
	"net/http"
	"strings"
	"testing"
	"time"

	"relist-panel/internal/httpbody"
)

func TestNewServerHasHeaderAndIdleTimeouts(t *testing.T) {
	h := http.NewServeMux()
	srv := newServer(":8080", h)

	if srv.Addr != ":8080" || srv.Handler != h {
		t.Errorf("Addr, Handler = %q, %v; want :8080 and the given handler", srv.Addr, srv.Handler)
	}
	if srv.ReadHeaderTimeout != 10*time.Second {
		t.Errorf("ReadHeaderTimeout = %v, want 10s", srv.ReadHeaderTimeout)
	}
	if srv.IdleTimeout != 2*time.Minute {
		t.Errorf("IdleTimeout = %v, want 2m", srv.IdleTimeout)
	}
	// httpbody.Lift takes this off again for a signed-in User.
	if srv.ReadTimeout != httpbody.Wait {
		t.Errorf("ReadTimeout = %v, want %v", srv.ReadTimeout, httpbody.Wait)
	}
	// Archive downloads, log streams and the terminal websocket outlive any
	// fixed limit on the answer.
	if srv.WriteTimeout != 0 {
		t.Errorf("WriteTimeout = %v, want none", srv.WriteTimeout)
	}
}

// The ReadTimeout ends with the request: a stream, or a websocket, that lives
// longer is not cut by it.
func TestALongAnswerOutlivesTheReadTimeout(t *testing.T) {
	const wait = 200 * time.Millisecond
	srv := newServer("", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/hijack" {
			conn, buffered, err := http.NewResponseController(w).Hijack()
			if err != nil {
				t.Error(err)
				return
			}
			defer conn.Close()
			io.WriteString(conn, "HTTP/1.1 101 Switching Protocols\r\n\r\n")
			line, _ := buffered.ReadString('\n')
			io.WriteString(conn, line)
			return
		}
		w.WriteHeader(http.StatusOK)
		http.NewResponseController(w).Flush()
		select {
		case <-r.Context().Done():
		case <-time.After(4 * wait):
			io.WriteString(w, "end")
		}
	}))
	srv.ReadTimeout = wait
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	go srv.Serve(listener)
	defer srv.Close()

	response, err := http.Get("http://" + listener.Addr().String() + "/stream")
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if body, err := io.ReadAll(response.Body); err != nil || string(body) != "end" {
		t.Errorf("stream = %q, %v", body, err)
	}

	conn, err := net.Dial("tcp", listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(10 * time.Second))
	io.WriteString(conn, "GET /hijack HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: x\r\n\r\n")
	time.Sleep(4 * wait)
	io.WriteString(conn, "still here\n")
	if raw, err := io.ReadAll(conn); err != nil || !strings.HasSuffix(string(raw), "still here\n") {
		t.Errorf("hijacked = %q, %v", raw, err)
	}
}
