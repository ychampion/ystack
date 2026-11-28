// Good examples: the same jobs done through the two reviewed choke points. Must lint clean.
package main

import (
	"context"
	"crypto/tls"
	"log/slog"
	"net/http"
	"os"

	"guardrailsgood/internal/run"
	"guardrailsgood/internal/safefile"
)

func main() {
	ctx := context.Background()
	if err := run.Run(ctx, run.Git, "status", "--short"); err != nil {
		slog.Error("git status failed", "err", err)
	}
	if err := safefile.Write(os.TempDir(), "state.json", []byte("{}")); err != nil {
		slog.Error("write failed", "err", err)
	}
	tr := &http.Transport{TLSClientConfig: &tls.Config{MinVersion: tls.VersionTLS12}}
	_ = tr
}
