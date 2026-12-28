# Guardrail recipes

Copyable configs and checks, each mapped to a bug class from `../ledger-template.md`. Every recipe has a
planted bad example it must catch and a good example it must pass, in ystack's `tests/guardrails/`;
`tests/guardrails.test.sh` runs them all. Copy a recipe, then copy its bad example into your own tests
so the guard keeps proving it fires.

The pattern in each: ban the dangerous API everywhere, and allow it in one reviewed choke point
(`internal/run`, `internal/safefile`, `trustedproxy`, `src/run`, `src/safefile`). Rename the choke
points to match your repo.

| Class | Go | TypeScript | Python | GitHub Actions | Any language |
| --- | --- | --- | --- | --- | --- |
| BC-01 untrusted input executed | `go/.golangci.yml`: depguard bans `os/exec` outside `internal/run`; gosec G204, G304, G305 | `typescript/guardrails.rules.mjs`: `child_process`, `vm`, `eval`, `new Function` | `python/ruff.toml`: `S` rules; `os.system`, `os.popen`, `pickle`, `yaml.load`, `marshal` banned | `github-actions/workflow-lint.yml`: zizmor `template-injection`, actionlint | `semgrep/untrusted-input-executed.yml` |
| BC-02 spoofable identity | `go/identityheader`: custom analyzer for `X-Forwarded-User` and similar reads outside `trustedproxy` | header reads banned | `getpass.getuser` banned | | `semgrep/spoofable-identity.yml` (headers, git author formats) |
| BC-03 parser disagreement | `go/differential`: fuzz the allowlist against a reference parser | | | | |
| BC-04 secrets in output | forbidigo bans `fmt.Print*` outside `cmd/` and tests | | | zizmor `artipacked` (persisted checkout credentials) | `semgrep/secret-in-output.yml` |
| BC-05 unsafe file writes | forbidigo bans `os.WriteFile`/`os.Create` outside `internal/safefile`; gosec G306 | `fs.writeFile*` banned outside `src/safefile` | `tempfile.mktemp` banned; S108 | | |
| BC-07 fail-open allowlists | | fail-open `if` selectors | | | `semgrep/fail-open-allowlist.yml` |
| BC-08 untested doc claims | | | | | `ci/check-doc-claims.ts` (bun) |
| BC-09 plaintext transit | gosec G107, G402 | `http://` literals, `rejectUnauthorized: false` | S501; `ftplib`, `telnetlib` banned | | `semgrep/plaintext-transit.yml` |
| BC-10 flaky shared resources | | | S108 | | `semgrep/shared-resource-in-tests.yml` (fixed ports, `/tmp` paths in tests) |
| State machine promises | | | | | `tla/MergeGate.tla` (PlusCal, TLC) |

BC-06 (an edit deleting its neighbours' settings) has no lint rule: guard it with a round-trip test that
writes a file with unknown keys and comments, runs the change, and asserts they survive.

## Using them

- **Go:** copy `go/.golangci.yml` (golangci-lint v2) and run `golangci-lint run ./...`. Build the analyzer
  with `go build -o identityheader ./cmd/identityheader` inside `go/identityheader`, then run it on your
  module as `./identityheader ./...` or `go vet -vettool=/abs/path/identityheader ./...`; `-allow=<pkg path>`
  names the choke-point package (default `trustedproxy`). Copy `go/differential` as a pattern:
  replace `Allowed` with your own check and the reference with the simplest correct version you can write;
  `go test -fuzz=FuzzAllowed` searches beyond the seeds.
- **TypeScript:** spread `guardrails.rules.mjs` into your flat config's `rules`, as `eslint.config.mjs` does,
  and turn rules off only for the choke-point folders.
- **Python:** merge `ruff.toml` into your `pyproject.toml` under `[tool.ruff]` (drop the top-level keys you already set).
- **GitHub Actions:** copy `workflow-lint.yml` to `.github/workflows/`. It pins every action by commit and
  runs with no default permissions. Make it a required check.
- **Semgrep:** `semgrep scan --config skills/guardrails/recipes/semgrep/ --error` in CI; `--test` with a
  folder of annotated fixtures proves each rule (`# ruleid:` lines must match, `# ok:` lines must not).
- **Doc claims:** `bun check-doc-claims.ts` (default: `README.md` and `docs/`). Each promise with a
  number or "guarantee" needs `<!-- tested: path#name -->`, `<!-- measured: path -->` or `<!-- claim-ok: reason -->`.
- **TLA+:** see `../references/model-checking.md`.

Adding a recipe: write the rule, plant a bad example and a good one in `tests/guardrails/`, add both to
`tests/guardrails.test.sh`, and make the rule's message name the class and the fix.
