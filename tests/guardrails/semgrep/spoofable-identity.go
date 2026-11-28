package fixtures

import (
	"net/http"
	"os/exec"
)

func who(r *http.Request) string {
	// ruleid: spoofable-identity-header-go
	user := r.Header.Get("X-Forwarded-User")
	// ok: spoofable-identity-header-go
	accept := r.Header.Get("Accept")
	// ruleid: spoofable-git-identity
	out, _ := exec.Command("git", "log", "-1", "--format=%ae").Output()
	return user + accept + string(out)
}
