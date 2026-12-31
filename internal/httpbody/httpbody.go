// Package httpbody bounds the request bodies of callers the panel does not
// know yet. Without a bound a sender that stops halfway keeps the connection,
// and what it sent so far, for as long as it likes.
//
// The servers give every request Wait to arrive (their ReadTimeout), whatever
// refuses it: net/http reads the rest of a refused body, to reuse the
// connection, before it sends the answer. Lift takes that off once the caller
// is known; Read takes in a small body for a route that knows nobody.
package httpbody

import (
	"bytes"
	"errors"
	"io"
	"net"
	"net/http"
	"time"
)

const (
	// PublicLimit is the most a route without a session reads. A passkey
	// answer is the largest body one takes, at 1 to 5 KiB.
	PublicLimit = 16 << 10
	// Wait is how long a request may take to arrive while nobody is known.
	Wait = 15 * time.Second
)

// Error is why Read refused a body, with the status to answer.
type Error struct {
	Status  int
	Message string
}

func (e *Error) Error() string { return e.Message }

// Read takes in r's whole body, at most limit bytes of it and within Wait,
// and leaves it in r.Body for the handler to decode. After an Error the
// connection keeps its deadline, so what net/http still reads of the body to
// reuse the connection cannot be held open either.
func Read(w http.ResponseWriter, r *http.Request, limit int64) *Error {
	return read(w, r, limit, Wait)
}

func read(w http.ResponseWriter, r *http.Request, limit int64, wait time.Duration) *Error {
	if r.Body == nil || r.Body == http.NoBody || r.ContentLength == 0 {
		return nil
	}
	_ = http.NewResponseController(w).SetReadDeadline(time.Now().Add(wait))
	if r.ContentLength > limit {
		return &Error{Status: http.StatusRequestEntityTooLarge, Message: "request body is too large"}
	}
	content, err := io.ReadAll(http.MaxBytesReader(w, r.Body, limit))
	if err != nil {
		var tooLarge *http.MaxBytesError
		var timeout net.Error
		switch {
		case errors.As(err, &tooLarge):
			return &Error{Status: http.StatusRequestEntityTooLarge, Message: "request body is too large"}
		case errors.As(err, &timeout) && timeout.Timeout():
			return &Error{Status: http.StatusRequestTimeout, Message: "request body took too long to arrive"}
		}
		return &Error{Status: http.StatusBadRequest, Message: "request body could not be read"}
	}
	Lift(w) // the body is in, and the handler may take its time
	r.Body = io.NopCloser(bytes.NewReader(content))
	return nil
}

// Lift takes the deadline off, for a caller who may send for as long as an
// upload takes.
//
// Setting a deadline fails only on a writer without a connection under it (a
// test's recorder), which has nothing to hold open.
func Lift(w http.ResponseWriter) {
	_ = http.NewResponseController(w).SetReadDeadline(time.Time{})
}
