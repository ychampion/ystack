// Command identityheader runs the analyzer on its own or as a vet tool:
//
//	go install ./cmd/identityheader
//	go vet -vettool="$(go env GOPATH)/bin/identityheader" ./...
package main

import (
	"golang.org/x/tools/go/analysis/singlechecker"

	"guardrails/identityheader"
)

func main() { singlechecker.Main(identityheader.Analyzer) }
