package a

import "net/http"

const userHeader = "x-forwarded-user"

func handler(w http.ResponseWriter, r *http.Request) {
	_ = r.Header.Get("X-Forwarded-For") // want `header "X-Forwarded-For" can be set by any client`
	_ = r.Header.Get(userHeader)         // want `header "X-Forwarded-User" can be set by any client`
	_ = r.Header.Values("x-real-ip")     // want `header "X-Real-Ip" can be set by any client`
	_ = r.Header["X-Forwarded-For"]      // want `header "X-Forwarded-For" can be set by any client`

	// Fine: not identity headers, or not a request header at all.
	_ = r.Header.Get("Accept")
	h := http.Header{}
	_ = h.Get("Content-Type")
	m := map[string]string{"X-Forwarded-For": "x"}
	_ = m["X-Forwarded-For"]
}
