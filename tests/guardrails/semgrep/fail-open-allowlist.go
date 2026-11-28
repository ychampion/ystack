package fixtures

func allowedGo(host string, allowedHosts []string) bool {
	// ruleid: fail-open-allowlist-go
	if len(allowedHosts) == 0 {
		return true
	}
	for _, h := range allowedHosts {
		if h == host {
			return true
		}
	}
	return false
}

func allowedGoClosed(host string, allowedHosts []string) bool {
	// ok: fail-open-allowlist-go
	if len(allowedHosts) == 0 {
		return false
	}
	return allowedHosts[0] == host
}

func emptyIsFine(items []string) bool {
	// ok: fail-open-allowlist-go
	if len(items) == 0 {
		return true
	}
	return false
}
