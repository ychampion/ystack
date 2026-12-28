// Package trustedproxy is the one place allowed to read forwarding headers, after checking the request
// came from the proxy.
package trustedproxy

import "net/http"

func ClientIP(r *http.Request, fromProxy bool) string {
	if !fromProxy {
		return r.RemoteAddr
	}
	return r.Header.Get("X-Forwarded-For")
}
