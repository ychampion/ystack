---
name: chores
description: >-
  Turn a recurring maintenance job into a prompt an agent can run alone, with a goal, a number to move
  and a condition to stop: flaky tests, dead code, bundle size, slow CI, dependency bumps. Use for
  "clean this up every week", "set up a nightly job for flaky tests", "keep the bundle small", "what
  could agents do overnight". Writes the prompt and offers a schedule; it never schedules by itself.
  To do one such job now, use `flaky-test`, `perf-loop` or `dep-upgrade`.
---

# Chores

A recurring job fails in two ways: it has no finish, so it wanders, or it hits the first obstacle and
reports "skipped". A good chore prompt has a number, a finish line and a next move.

## 1. Pick the job and measure it

Take the template below that fits, or write one in the same shape. Run its measuring command now, in
this repository. That gives today's number, proves the command works, and may show the job isn't worth
it: say so when the number is already fine.

## 2. Fill the prompt

Every placeholder is replaced by something real from this repository; every command has been run once.

```
Goal: <one sentence>
Metric: <command> -> <what it prints>. Today: <number>. Target: <number>.
Scope: <folders, and what to leave alone>
Each run: <how much: one test, one package, one hour>
How: <skill to use, or the steps>
Done when: <exit condition a script could check>
Stuck: <the block below>
Deliver: <branch and pull request, or a report>, with the metric before and after.
```

The **Stuck** block goes into every prompt as it is:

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
after their yes.

## Templates

### Flaky tests
```
Goal: no test in <suite> fails without a code change.
Metric: tests that both passed and failed on the same commit in the last <N> CI runs. Target: 0.
Each run: the one that fails most often.
How: the flaky-test skill. First make it fail here.
Done when: it failed before the fix, and passes 20 times in a row after it in the same context that made
it fail. No retry, skip or longer timeout counts as a fix.
```

### Dead code
```
Goal: remove code nothing uses.
Metric: <knip | vulture | staticcheck | cargo machete> findings. Today: <n>. Target: <n>.
Each run: one module, one pull request under 300 lines.
How: for each finding look for uses the tool can't see: names in strings, config, templates, dynamic
imports, public exports, other repositories. Delete what has none; add what has one to the tool's
ignore list with the reason.
Done when: the findings in this module are 0, and build and tests pass.
```

### Bundle size
```
Goal: <entry> ships less JavaScript.
Metric: gzipped size of <entry> from <build command>. Today: <kB>. Target: <kB>.
Each run: the largest item in the bundle report that can go.
How: the perf-loop skill with size as the number. Usual wins: a heavy package for a small job, a second
copy of one package, code only one route needs.
Done when: the target is met, or the three largest items each have a line saying why they stay.
```

### CI time
```
Goal: nobody waits for CI.
Metric: p90 minutes from push to result over the last 50 runs (gh run list --json createdAt,updatedAt,
conclusion,name -L 50). Today: <min>. Target: <min>.
Each run: the slowest step on the slowest path.
How: the perf-loop skill on that step: caching, splitting, work done twice, tests that sleep.
Done when: p90 over 20 runs after the change meets the target, with the same tests run as before.
```

### Dependencies
```
Goal: no dependency more than <one minor | 90 days> behind, no known vulnerability.
Metric: <outdated command> count and <audit command> count. Today: <n>, <n>. Target: 0 and 0.
Each run: security fixes first, then up to five packages.
How: the dep-upgrade skill, one commit per package. Leave out releases younger than <7> days.
Done when: both counts are at target, or each package left has a line with what blocks it and which
version would unblock it.
```
