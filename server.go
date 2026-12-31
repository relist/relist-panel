package main

import (
	"net/http"
	"time"

	"relist-panel/internal/httpbody"
)

// newServer is the panel's HTTP server. ReadHeaderTimeout drops a connection
// that never finishes its request line and headers, ReadTimeout one that
// never finishes its body, and IdleTimeout reaps idle keep-alives. Uploads run
// for as long as the transfer does, so auth.Middleware takes the ReadTimeout
// off for a signed-in User. It ends with the request, so it does not touch a
// long answer, and there is deliberately no WriteTimeout: archive downloads,
// log streams and the terminal websocket have no set length either.
func newServer(addr string, handler http.Handler) *http.Server {
	return &http.Server{
		Addr:              addr,
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       httpbody.Wait,
		IdleTimeout:       2 * time.Minute,
	}
}
