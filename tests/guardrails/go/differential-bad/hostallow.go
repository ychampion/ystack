// A planted bad allowlist check: string prefix matching instead of parsing. The recipe's fuzz test, copied
// next to this file by the test runner, must fail on it.
package hostallow

import "strings"

func Allowed(rawURL, suffix string) bool {
	return strings.HasPrefix(strings.ToLower(rawURL), "https://"+suffix) ||
		strings.Contains(strings.ToLower(rawURL), "."+suffix)
}
