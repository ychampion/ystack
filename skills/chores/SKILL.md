---
name: chores
description: >-
  Turn a recurring job into a routine an agent can run alone, with a number to move and a condition to
  stop: bug reports into tested fixes, crashes, flaky tests, dead code, docs, slow CI, dependency bumps.
  Use for "turn on a routine for X", "clean this up every week", "what could agents do overnight", or a
  project's own verify skill. Offers a schedule; never schedules by itself. To do one such job now, use
  `flaky-test`, `perf-loop` or `dep-upgrade`.
---

# Chores

A recurring job fails in two ways: it has no finish, so it wanders, or it hits the first obstacle and
reports "skipped". A good chore prompt has a number, a finish line and a next move.

## 1. Pick the job and measure it

**Is anyone waiting for it?** A routine pays on a project that people use or that a team ships every week. Look:

```
git log --since="14 days ago" --invert-grep --grep="^Routine: " --oneline | wc -l    # work by anyone but routines
gh issue list --state all --search "created:>=<the date 14 days ago>" --json number -q length
```

Both near 0, and no users the person can name: say that a routine isn't worth its cost here, and do the job once instead.

**Can the project check itself?** If it has an app that runs and no verify skill, write that first: `references/verify-skill.md`.

Take the template that fits from `references/templates.md`, or write one in the same shape. Run its measuring command now, in
this repository. That gives today's number, proves the command works, and may show the job isn't worth
it: say so when the number is already fine.

## 2. Fill the prompt

Every placeholder is replaced by something real from this repository; every command has been run once.

```
First: <the line on a quiet project, below>
Goal: <one sentence>
Metric: <command> -> <what it prints>. Today: <number>. Target: <number>.
Scope: <folders, and what to leave alone>
Each run: <how much: one test, one package, one hour>
How: <skill to use, or the steps>
Done when: <exit condition a script could check>
Stuck: <the block below>
Deliver: <branch and pull request, or a report>, with the metric before and after.
```

These two go into every prompt as they are. Every commit a routine makes ends with the line `Routine: <name>`, so that its
own work doesn't count as life.

```
If nobody but routines has committed in 14 days and no new issue or report came in, do nothing else: set this routine to
"paused" in docs/routines.md, tell the owner once, and stop. It starts again when they say so.
```

```
If you can't reproduce or finish it, "skipped" is not a result. Say what you ran and what you saw. Then
try a second approach that differs in kind (another environment, order, load or tool, or the history of
the code). If that fails too, propose the next concrete step: the exact command, log line or access
that would settle it, and who can do it.
```

## 3. Try it, then offer the schedule

Run the prompt once by hand, or in a subagent, and fix what it got wrong. Then show the person the
prompt, what one run did and took, and a schedule that fits how fast the number moves. They decide.
Offer the way their setup has: `/schedule` or `/loop` in Claude Code, cron, or a CI job. Set it up
after their yes, and write it into `docs/routines.md`, the one place that says what runs here:

```
| Routine | State | Number and command | Target | When | Last run |
| --- | --- | --- | --- | --- | --- |
| feedback | on | open reports over 2 days old: `gh issue list ...` | 0 | weekdays 9:00 | Jan 4: 3 to 1 |
```

Each run reads its row first and stops if it isn't `on`, then writes its number. Three runs that moved nothing: set it to
`paused` and say why. To turn one off, the owner changes the word.

Changing a tool (a linter, a test runner) is a one-time job, not a routine: show the gain on this project first with
`perf-loop`'s `scripts/compare.mjs`, and change nothing when it is small.
