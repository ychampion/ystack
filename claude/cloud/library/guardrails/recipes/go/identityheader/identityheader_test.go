package identityheader_test

import (
	"testing"

	"golang.org/x/tools/go/analysis/analysistest"

	"guardrails/identityheader"
)

// testdata/src/a holds planted bad reads (each marked "want") and good ones; testdata/src/trustedproxy may
// read the headers and must produce nothing.
func TestAnalyzer(t *testing.T) {
	analysistest.Run(t, analysistest.TestData(), identityheader.Analyzer, "a", "trustedproxy")
}
