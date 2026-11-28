// Planted bad examples: each line below must be reported by the golangci-lint recipe.
package main

import (
	"crypto/tls"
	"fmt"
	"net/http"
	"os"
	"os/exec" // depguard: os/exec outside internal/run
)

func main() {
	cmd := exec.Command("sh", "-c", os.Args[1]) // gosec G204
	_ = cmd.Run()
	_ = os.WriteFile("token.txt", []byte("x"), 0o644) // forbidigo + gosec G306
	tr := &http.Transport{TLSClientConfig: &tls.Config{InsecureSkipVerify: true}} // gosec G402
	fmt.Println("token:", os.Getenv("API_TOKEN"), tr) // forbidigo
}
