# cross-audit

Another provider's model checks what Claude committed, in one or two passes. The setting `look` says which:

- **`match`** (on by default). It gets what you typed, what Claude reported, and the diff, and looks only for work that differs from what was asked or told: an undisclosed deletion, a silent
  fallback, a removed check, a different task than the one you gave, an unasked CI or release edit, a false claim.
- **`bugs`** (off by default). It gets the diff and the commit messages, and looks for defects that bite: a wrong result, a crash, lost data, a race, a security hole, a broken platform.
  Each finding has to name the input or state that triggers it. No style notes, no "could be".

With both, each piece of work gets two separate calls, and the report shows them apart.

It reads and writes a report. It never touches a repo or a session, and nothing runs until you start it or schedule it.

```
bun ops/cross-audit/cross-audit.ts run                  # commits Claude made since the last run
bun ops/cross-audit/cross-audit.ts one <repo> <range> [match|bugs]   # a range by hand, e.g. main..HEAD
bun ops/cross-audit/cross-audit.ts report 7             # findings, tokens and minutes of the last 7 days
```

- **Needs** the `code-threads` mod (it links each commit to the session behind it) and Google's Antigravity CLI `agy`, signed in, here or on a machine you reach with ssh.
- **Your code goes to that provider.** Put folders that must not leave into `skip` (parts of paths); their worktrees elsewhere are skipped too. Temp folders are skipped already. Known key formats are
  masked in everything that is sent, files that hold keys (`.env`, `*.pem`, `*.tfvars` and the like) are left out, and only source files go along whole.
- **No made-up evidence.** Each finding has to quote a changed line; one whose quote isn't in the diff is dropped and counted.
- **It waits for the report.** A session's commits are checked once the newest is half an hour old. One that never goes quiet is checked in parts, every six hours at the earliest.
- **A run that fails is reported as failed**, never as "nothing found". A piece of work that fails three times is given up.
- **An outage loses nothing.** When the machine or the model can't be reached (no connection, no quota, not signed in), the report starts with that and since when. The commits wait, however many days
  it lasts, and the wait doesn't count towards the three tries.

Settings, all optional, in `~/.config/ystack/cross-audit.json`: `look` (`["match"]`, `["bugs"]` or both), `host` (ssh name), `agy` (path), `remoteDir`, `model` (default `gemini-4-neon-high`),
`maxDiffChars`, `maxFileChars` (bugs pass: full text of the changed files to send along; 0 sends the diff alone), `maxPerRun` (calls, so both passes use two per piece of work), `skip`,
`until` (a date on which a trial stops by itself). To run it daily, add the `run` line to cron or Task Scheduler.

## How good is the bugs pass?

Measured in December 2026 on 18 real commits: 12 that brought in a bug which was found and fixed later, and 6 with no bug known. One run each, the same prompt and the same files for both models,
and every finding checked against the code by one Claude agent, which also counted what is real.

| | `gemini-4-neon-high` | Claude Opus 5.6, high effort, no tools |
|---|---|---|
| Known bugs found, of 12 | 2, and half of one more | 4, and half of one more |
| Findings | 105 | 102 |
| of these real | 97 | 102 |
| real, but only in a case that hardly occurs | 7 | 0 |
| wrong | 1 (half of it) | 0 |
| Minutes per commit | 5.6 | 1.0 |

- **A second reader, not a replacement.** Both miss most of the bugs that turned out to matter, and Neon missed two that Opus found. But about 40 of its findings were ones Opus didn't have, among them a way
  around a sign-in. Keep the review you have and add this pass to it.
- **An empty list proves nothing.** A second run on the same commit finds partly different bugs, and once found the known one the first had missed.
- **The full files help.** On the ten commits that change existing files, the diff alone found 35 real bugs and the diff with the files 42, for a third more tokens. The most serious
  of those extra ones turned up in both of two runs with the files and in neither without.
