# Bug-class ledger

<!-- Copy to docs/bug-classes.md. Point to it from AGENTS.md / CLAUDE.md / CONTRIBUTING.md:
     "Read docs/bug-classes.md before opening a PR; every review finding gets a class and a decision here." -->

Every review finding, CI failure that was a real bug, and escaped bug gets a class here and a decision:
**eliminated** (it can't be written any more), **guarded** (a lint rule, CI check or generated test catches
it, proven by a planted bad example), or **recorded** (no guard yet; reviewers check it with the attack
input listed).

## Risk tiers

<!-- Fill in the path globs for this repo. A PR takes the highest tier any changed file or change hits. -->

| Tier | Paths and triggers | Review |
| --- | --- | --- |
| 0 | `docs/**`, `**/*.md`, `**/*_test.*`, `tests/**`, lockfile-only bumps, generated files | gates only |
| 1 | `src/auth/**`, `src/run/**`, `src/safefile/**`, `**/migrations/**`, `.github/workflows/**`, anything that parses outside input | one combined code and security review |
| 2 | <state machines with a safety promise: approvals, payments, locks, merge or deploy gates> | tier 1 plus a model check or runtime proof |

## Targets

<!-- Set these yourself; review-metrics.ts reports the actuals. -->

- Reverts: under 2% of merged PRs (30-day window).
- Quick fix-forwards (a fix PR on the same files within 3 days): under 5%.
- A path moves down a tier after 20 reviews in a row with no MUST, and back up on the first escaped bug.

## Classes

<!-- Ten common classes to start from. Delete the ones this repo can't have; add your own as BC-11 and up.
     "Seen" lists PRs or incidents; "Guard" names the rule or check; "Proof" names the test that plants
     the bad pattern and expects it to be caught. -->

| ID | Class | Seen | Decision | Guard | Proof | Attack input for reviewers |
| --- | --- | --- | --- | --- | --- | --- |
| BC-01 | Untrusted input or files trusted: outside data becomes a command, path, query, HTML or prompt without a check | | | | | A file name like `--output=/etc/x` or `; rm -rf ~`; a PR body that contains `${{ }}` |
| BC-02 | Identity from a spoofable field: a header, git author, env var or client claim used as who someone is | | | | | `X-Forwarded-User: admin`; a commit authored as a maintainer's email |
| BC-03 | Two parsers disagree: the check and the use parse the same input differently | | | | | `https://good.com@evil.net/`, `good.com.evil.net`, mixed case, trailing dot, percent-encoding |
| BC-04 | Secrets in output: keys or tokens in logs, errors, CI output, artifacts or proof | | | | | An error path that prints the request with its `Authorization` header |
| BC-05 | Unsafe file writes: following symlinks, non-atomic writes, races, wrong modes for secrets (not 0600) | | | | | A symlink at the target path; two writers at once; a crash mid-write |
| BC-06 | An edit deletes its neighbours: rewriting a config or settings file drops keys the change didn't own | | | | | A settings file with an unknown key and a comment; run the change, diff the file |
| BC-07 | Allowlists that are too broad or fail open: empty list allows all, wildcard or prefix match, error means allow | | | | | An empty list; a lookup that throws; `evil-good.com` against a `good.com` suffix |
| BC-08 | Docs or NOTICE claim what the code doesn't back: limits, guarantees, licences, speed-ups | | | | | Each number or "never"/"always" in the diff: which test proves it? |
| BC-09 | Plaintext or replayable transit: unsigned or unencrypted sends, TLS checks off, no expiry or nonce | | | | | Replay a captured request an hour later; `http://` endpoint in config |
| BC-10 | Flaky tests from shared resources: fixed ports, `/tmp` names, shared Docker or runner state, wall-clock sleeps | | | | | Run the suite twice in parallel on one machine |

## Baselines

<!-- When a new guard finds existing hits that aren't fixed in the same change, list them here with a date
     and an owner, and remove each line when it's fixed. -->

| Guard | Date | Existing hits | Plan |
| --- | --- | --- | --- |

## Review log

<!-- One row per review, written by whoever ran it. scripts/review-metrics.ts reads this table:
     keep the first six columns in this order. PR: #123 or a link. Tier: 0, 1 or 2. Classes: ids, comma-separated, or "-". -->

| PR | Date | Tier | MUST | SHOULD | Classes | Escaped later |
| --- | --- | --- | --- | --- | --- | --- |
