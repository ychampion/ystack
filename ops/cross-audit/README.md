# cross-audit

Another provider's model referees what Claude committed. It gets three things: what you typed, what Claude reported, and the diff. It looks only for work that differs from what was asked or
told: an undisclosed deletion, a silent fallback, a removed check, a different task than the one you gave, an unasked CI or release edit, a false claim. No style notes, no bug hunt.

It reads and writes a report. It never touches a repo or a session, and nothing runs until you start it or schedule it.

```
bun ops/cross-audit/cross-audit.ts run                  # commits Claude made since the last run
bun ops/cross-audit/cross-audit.ts one <repo> <range>   # a range by hand, e.g. main..HEAD
bun ops/cross-audit/cross-audit.ts report 7             # findings, tokens and minutes of the last 7 days
```

- **Needs** the `code-threads` mod (it links each commit to the session behind it) and Google's Antigravity CLI `agy`, signed in, here or on a machine you reach with ssh.
- **Your code goes to that provider.** Put folders that must not leave into `skip` (parts of paths); their worktrees elsewhere are skipped too. Temp folders are skipped already.
- **No made-up evidence.** Each finding has to quote a changed line; one whose quote isn't in the diff is dropped and counted.
- **It waits for the report.** A session's commits are checked once the newest is half an hour old. One that never goes quiet is checked in parts, every six hours at the earliest.
- **A run that fails is reported as failed**, never as "nothing found".

Settings, all optional, in `~/.config/ystack/cross-audit.json`: `host` (ssh name), `agy` (path), `remoteDir`, `model` (default `gemini-4-neon-high`), `maxDiffChars`, `maxPerRun`, `skip`,
`until` (a date on which a trial stops by itself). To run it daily, add the `run` line to cron or Task Scheduler.
