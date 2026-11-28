#!/usr/bin/env bash
# Proves each guardrail recipe in skills/guardrails/recipes catches its planted bad example and passes the
# good one. Fixtures live in tests/guardrails/.
#
#   bash tests/guardrails.test.sh                      # a recipe whose tool is missing is skipped
#   GUARDRAILS_STRICT=1 bash tests/guardrails.test.sh  # a missing tool fails instead
#
# Tools: go and golangci-lint v2 (Go), semgrep, ruff, bun (eslint, installed from tests/guardrails/typescript),
# actionlint and zizmor (GitHub Actions), java plus tla2tools.jar (TLA+; set TLA2TOOLS=/path/to/tla2tools.jar).
# The Go analyzer and the eslint fixtures download their pinned dependencies on the first run.
# Exit code 0 when nothing failed.
set -u

REPO="$(cd "$(dirname "$0")/.." && pwd -P)"
R="$REPO/skills/guardrails/recipes"
F="$REPO/tests/guardrails"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/guardrails-test.XXXXXX")" || { echo "mktemp failed" >&2; exit 1; }
[ -n "$TMP" ] && [ -d "$TMP" ] || { echo "mktemp gave no directory" >&2; exit 1; }
trap 'rm -rf "$TMP"' EXIT

PASS=0; FAIL=0; SKIP=0
ok() { PASS=$((PASS + 1)); echo "  ok    $1"; }
bad() { FAIL=$((FAIL + 1)); echo "  FAIL  $1"; [ -z "${2:-}" ] || printf '%s\n' "$2" | tail -n 25 | sed 's/^/        /'; }
skip() {
  if [ -n "${GUARDRAILS_STRICT:-}" ]; then bad "$1 (tool missing)"; else SKIP=$((SKIP + 1)); echo "  skip  $1"; fi
}
section() { echo ""; echo "== $1"; }
need() { # TOOL... : all on PATH?
  for t in "$@"; do command -v "$t" >/dev/null 2>&1 || return 1; done
}
# expect_fail DESC PATTERN... : last command (OUT, RC) must fail and print every pattern
expect_fail() {
  d="$1"; shift
  [ "$RC" -ne 0 ] || { bad "$d: expected findings, got exit 0" "$OUT"; return; }
  for p in "$@"; do printf '%s' "$OUT" | grep -qE -- "$p" || { bad "$d: no '$p' in the output" "$OUT"; return; }; done
  ok "$d"
}
expect_pass() { if [ "$RC" -eq 0 ]; then ok "$1"; else bad "$1: exit $RC" "$OUT"; fi; }
run() { OUT="$("$@" 2>&1)"; RC=$?; }
run_in() { d="$1"; shift; OUT="$(cd "$d" && "$@" 2>&1)"; RC=$?; }

section "Go: golangci-lint (depguard, forbidigo, gosec)"
if need go golangci-lint; then
  run golangci-lint config verify --config "$R/go/.golangci.yml"; expect_pass "the config is valid for golangci-lint v2"
  run_in "$F/go/bad" golangci-lint run --config "$R/go/.golangci.yml" ./...
  expect_fail "planted bad code is reported" '\(depguard\)' '\(forbidigo\)' 'G204' 'G306' 'G402'
  run_in "$F/go/good" golangci-lint run --config "$R/go/.golangci.yml" ./...
  expect_pass "the same jobs through the reviewed choke points lint clean"
else skip "golangci-lint recipe: needs go and golangci-lint"; fi

section "Go: custom analyzer (identityheader) and differential fuzz test"
if need go; then
  run_in "$R/go/identityheader" go test ./...
  expect_pass "analyzer reports every planted header read (want comments) and nothing in trustedproxy"
  run_in "$R/go/identityheader" go vet ./...
  expect_pass "analyzer code vets clean"
  run_in "$R/go/differential" go test ./...
  expect_pass "the parsing allowlist agrees with the reference on every seed"
  mkdir -p "$TMP/diff" && cp "$F/go/differential-bad/"* "$TMP/diff/" && cp "$R/go/differential/hostallow_fuzz_test.go" "$TMP/diff/"
  run_in "$TMP/diff" go test ./...
  expect_fail "a string-matching allowlist fails the same fuzz test" 'reference says false' 'example\.com\.evil\.net'
else skip "Go analyzer and fuzz recipe: needs go"; fi

section "Python: ruff (bandit rules, banned APIs)"
if need ruff; then
  run ruff check --no-cache --config "$R/python/ruff.toml" --output-format concise "$F/python/bad.py"
  expect_fail "planted bad code is reported" 'TID251 .os\.system' 'TID251 .pickle\.loads' 'TID251 .yaml\.load' 'TID251 .getpass\.getuser' 'S602' 'S501' 'S108'
  run ruff check --no-cache --config "$R/python/ruff.toml" "$F/python/good.py"
  expect_pass "safe equivalents lint clean"
else skip "ruff recipe: needs ruff"; fi

section "TypeScript: eslint (no-restricted-imports, -syntax, -properties)"
if need bun; then
  if [ -x "$F/typescript/node_modules/.bin/eslint" ] || [ -f "$F/typescript/node_modules/eslint/bin/eslint.js" ] || (cd "$F/typescript" && bun install --frozen-lockfile >/dev/null 2>&1); then
    run_in "$F/typescript" bun ./node_modules/eslint/bin/eslint.js bad.ts
    expect_fail "planted bad code is reported (10 lines)" 'no-restricted-imports' 'no-restricted-properties' 'spoofable identity' 'fail-open allowlist' 'plaintext secrets in transit' 'untrusted input executed' '10 problems'
    run_in "$F/typescript" bun ./node_modules/eslint/bin/eslint.js good.ts
    expect_pass "safe equivalents lint clean"
  else bad "bun install in tests/guardrails/typescript failed"; fi
else skip "eslint recipe: needs bun"; fi

section "Semgrep: cross-language rules"
if need semgrep; then
  run env SEMGREP_SEND_METRICS=off semgrep --validate --metrics=off --config "$R/semgrep/"
  expect_pass "every rule file is valid"
  run env SEMGREP_SEND_METRICS=off semgrep --test --metrics=off --config "$R/semgrep/" "$F/semgrep/"
  if [ "$RC" -eq 0 ] && printf '%s' "$OUT" | grep -q 'All tests passed'; then
    ok "every ruleid line is found and no ok line is ($(printf '%s' "$OUT" | grep -oE '[0-9]+/[0-9]+: ' | head -1)tests)"
  else bad "semgrep --test" "$OUT"; fi
else skip "semgrep recipe: needs semgrep"; fi

section "GitHub Actions: actionlint and zizmor"
if need actionlint; then
  run actionlint "$R/github-actions/workflow-lint.yml"; expect_pass "actionlint: the recipe workflow is clean"
  run actionlint "$F/github-actions/bad.yml"; expect_fail "actionlint: the planted injection is reported" 'potentially untrusted'
else skip "actionlint: not installed"; fi
if need zizmor; then
  run zizmor --offline --no-progress "$R/github-actions/workflow-lint.yml"; expect_pass "zizmor: the recipe workflow has no findings"
  run zizmor --offline --no-progress "$F/github-actions/bad.yml"
  expect_fail "zizmor: injection, dangerous trigger, unpinned and persisted credentials are reported" 'template-injection' 'dangerous-triggers' 'unpinned-uses' 'artipacked'
else skip "zizmor: not installed"; fi

section "TLA+: the merge-gate model"
JAR="${TLA2TOOLS:-}"
if need java && [ -n "$JAR" ] && [ -f "$JAR" ]; then
  cp "$R/tla/MergeGate.tla" "$R/tla/MergeGate.cfg" "$R/tla/MergeGateBuggy.cfg" "$TMP/"
  run_in "$TMP" java -XX:+UseParallelGC -cp "$JAR" tlc2.TLC -config MergeGate.cfg -workers 1 -metadir "$TMP/m1" MergeGate.tla
  if [ "$RC" -eq 0 ] && printf '%s' "$OUT" | grep -q 'No error has been found'; then ok "TLC: the gate that compares commits keeps the promise"
  else bad "TLC on MergeGate.cfg" "$OUT"; fi
  run_in "$TMP" java -XX:+UseParallelGC -cp "$JAR" tlc2.TLC -config MergeGateBuggy.cfg -workers 1 -metadir "$TMP/m2" MergeGate.tla
  expect_fail "TLC: the gate that only reads 'green' merges an unchecked commit" 'Invariant OnlyCheckedMerged is violated'
  mkdir -p "$TMP/pcal" && cp "$R/tla/MergeGate.tla" "$TMP/pcal/"
  run_in "$TMP/pcal" java -cp "$JAR" pcal.trans -nocfg MergeGate.tla
  if [ "$RC" -eq 0 ] && diff -q "$TMP/pcal/MergeGate.tla" "$R/tla/MergeGate.tla" >/dev/null; then ok "the committed TLA+ translation matches the PlusCal"
  else bad "MergeGate.tla: re-run pcal.trans, the translation is out of date" "$OUT"; fi
else skip "TLA+ model: needs java and TLA2TOOLS=/path/to/tla2tools.jar"; fi

echo ""
echo "guardrail recipes: $PASS passed, $FAIL failed, $SKIP skipped"
[ "$FAIL" -eq 0 ]
