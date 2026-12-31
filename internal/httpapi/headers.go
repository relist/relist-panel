package httpapi

import "net/http"

// securityHeaders sets, on every answer, what tells a browser how to treat
// the panel's pages. No page may show the panel in a frame: a sibling
// subdomain (an app this panel deployed, say) is the same site, so the panel
// would load there signed in, and the app could lay its own buttons over a
// Delete or an Approve. The refusal of other origins' writes does not help,
// since a click in the frame is the panel's own request.
//
// The referrer goes to the panel itself only: an invite's token is in its
// page's address. It is not dropped altogether, which would also turn the
// Origin that the refusal reads into "null".
func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", "frame-ancestors 'none'")
		h.Set("X-Frame-Options", "DENY")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "same-origin")
		next.ServeHTTP(w, r)
	})
}
