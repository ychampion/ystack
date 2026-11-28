// Package identityheader is a small go/analysis analyzer that reports reads of request headers any client
// can set (X-Forwarded-For, X-Real-IP, X-Forwarded-User, ...). Identity must come from the authenticated
// principal; only a trusted-proxy package, which checks the request came from your proxy, may read them.
//
// Bug class: identity from a spoofable field.
//
// It needs type information, which is why it is an analyzer and not a text rule: it only fires on
// net/http.Header, and it resolves constants, so a header name kept in a const elsewhere is still caught.
package identityheader

import (
	"go/ast"
	"go/constant"
	"go/types"
	"net/textproto"
	"strings"

	"golang.org/x/tools/go/analysis"
	"golang.org/x/tools/go/analysis/passes/inspect"
	"golang.org/x/tools/go/ast/inspector"
)

// Spoofable holds canonical header names a client can send with any value.
var Spoofable = map[string]bool{
	"Forwarded":         true,
	"X-Client-Ip":       true,
	"X-Forwarded-Email": true,
	"X-Forwarded-For":   true,
	"X-Forwarded-Host":  true,
	"X-Forwarded-User":  true,
	"X-Real-Ip":         true,
	"X-Remote-User":     true,
	"X-User":            true,
	"X-User-Id":         true,
}

// Analyzer reports reads of spoofable identity headers outside the allowed packages.
var Analyzer = &analysis.Analyzer{
	Name:     "identityheader",
	Doc:      "reports reads of client-settable identity headers outside the trusted-proxy package",
	Requires: []*analysis.Analyzer{inspect.Analyzer},
	Run:      run,
}

var allow string

func init() {
	Analyzer.Flags.StringVar(&allow, "allow", "trustedproxy",
		"comma-separated package path suffixes allowed to read these headers")
}

func allowed(pkg string) bool {
	for _, s := range strings.Split(allow, ",") {
		s = strings.TrimSpace(s)
		if s != "" && (pkg == s || strings.HasSuffix(pkg, "/"+s)) {
			return true
		}
	}
	return false
}

func isHeader(t types.Type) bool {
	return t != nil && types.TypeString(t, nil) == "net/http.Header"
}

// headerName returns the canonical header name if e is a string constant.
func headerName(pass *analysis.Pass, e ast.Expr) (string, bool) {
	tv, ok := pass.TypesInfo.Types[e]
	if !ok || tv.Value == nil || tv.Value.Kind() != constant.String {
		return "", false
	}
	return textproto.CanonicalMIMEHeaderKey(constant.StringVal(tv.Value)), true
}

func report(pass *analysis.Pass, n ast.Node, name string) {
	pass.Reportf(n.Pos(), "header %q can be set by any client: take identity from the authenticated principal, "+
		"or read it only in the trusted-proxy package", name)
}

func run(pass *analysis.Pass) (any, error) {
	if allowed(pass.Pkg.Path()) {
		return nil, nil
	}
	insp := pass.ResultOf[inspect.Analyzer].(*inspector.Inspector)
	insp.Preorder([]ast.Node{(*ast.CallExpr)(nil), (*ast.IndexExpr)(nil)}, func(n ast.Node) {
		switch n := n.(type) {
		case *ast.CallExpr: // h.Get("X-Forwarded-For"), h.Values(name)
			sel, ok := n.Fun.(*ast.SelectorExpr)
			if !ok || len(n.Args) == 0 || (sel.Sel.Name != "Get" && sel.Sel.Name != "Values") {
				return
			}
			if !isHeader(pass.TypesInfo.TypeOf(sel.X)) {
				return
			}
			if name, ok := headerName(pass, n.Args[0]); ok && Spoofable[name] {
				report(pass, n, name)
			}
		case *ast.IndexExpr: // h["X-Forwarded-For"]
			if !isHeader(pass.TypesInfo.TypeOf(n.X)) {
				return
			}
			if name, ok := headerName(pass, n.Index); ok && Spoofable[name] {
				report(pass, n, name)
			}
		}
	})
	return nil, nil
}
