package hostallow

import (
	"net/url"
	"strings"
	"testing"
)

// reference is deliberately slow and plain: parse with the standard library, compare labels.
// Replace it with whatever your real consumer uses (the browser's URL parser, the HTTP client, the proxy).
func reference(rawURL, suffix string) bool {
	u, err := url.Parse(rawURL)
	if err != nil || !strings.EqualFold(u.Scheme, "https") || u.User != nil || u.Opaque != "" {
		return false
	}
	host := strings.ToLower(u.Hostname())
	host = strings.TrimSuffix(host, ".")
	hl := strings.Split(host, ".")
	sl := strings.Split(suffix, ".")
	if len(hl) < len(sl) {
		return false
	}
	for i := range sl {
		if hl[len(hl)-len(sl)+i] != sl[i] {
			return false
		}
	}
	return true
}

// Seeds are the inputs that broke hand-written checks before; "go test" runs them every time, and
// "go test -fuzz=FuzzAllowed -fuzztime=30s" searches for new ones.
var seeds = []string{
	"https://example.com/",
	"https://api.example.com/x",
	"https://EXAMPLE.com",
	"https://example.com./",
	"https://example.com.evil.net/",
	"https://evil.net/?https://example.com",
	"https://example.com@evil.net/",
	"https://notexample.com/",
	"http://example.com/",
	"https://example.com:8443/",
	"https://[::1]/",
	"//example.com/",
}

func FuzzAllowed(f *testing.F) {
	for _, s := range seeds {
		f.Add(s)
	}
	f.Fuzz(func(t *testing.T, raw string) {
		if got, want := Allowed(raw, "example.com"), reference(raw, "example.com"); got != want {
			t.Fatalf("Allowed(%q) = %v, reference says %v", raw, got, want)
		}
	})
}
