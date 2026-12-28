// Package hostallow is the example for the parser-disagreement class: a URL allowlist check. The fuzz test
// next to it is the copyable part: it compares the production check against a slow, obviously correct
// reference built on the standard library parser, so any input where the two disagree fails the test.
package hostallow

import (
	"net/url"
	"strings"
)

// Allowed reports whether rawURL is an https URL whose host is suffix or a subdomain of it.
// suffix must be lower case without a trailing dot, for example "example.com".
func Allowed(rawURL, suffix string) bool {
	u, err := url.Parse(rawURL)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Opaque != "" {
		return false
	}
	host := strings.TrimSuffix(strings.ToLower(u.Hostname()), ".")
	return host == suffix || strings.HasSuffix(host, "."+suffix)
}
