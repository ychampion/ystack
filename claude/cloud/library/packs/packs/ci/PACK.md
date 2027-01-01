---
name: ci
problem: CI that people wait for
use: pull requests stuck waiting on checks, jobs that repeat work, a growing CI bill, where to cut first
not: one flaky test (the flaky-test skill), slow app code (perf-loop), setting up a first pipeline
also: pipeline, github actions, build times, slow builds
checked: 2027-01-02
---

# Faster CI

Measure, fix the one job everybody waits for, measure again. The rest of this pack is for choosing that fix well.

## 1. See where the time goes (one command)

```bash
node <this folder>/scripts/ci-times.mjs test.yml --runs 40     # GitHub Actions; reads only, needs gh
```

It prints how long people wait, which job finishes last and what the wait would be without it, set-up against work in
each job, and steps that several jobs repeat. On another CI, get the same five numbers from its API before you change
anything. Work on any job but the last one to finish saves money, not waiting.

## 2. Pick the fix

| What the numbers show | Try first | Where |
| --- | --- | --- |
| One step is most of the slowest job | Split or parallelise inside that step, on the same machine | [worked example](worked-example.md) |
| Runs for commits nobody needs any more | Cancel replaced runs, on pull requests only | [gate.yml](examples/gate.yml) |
| Set-up is over a fifth of a job | Merge tiny jobs, install less, bake the image. Not more machines | [gate.yml](examples/gate.yml) |
| Long tests, little set-up, the machine busy | Split over machines by time, not by file count | [split.mjs](examples/split.mjs) |
| The machine is idle while tests run | Turn on parallel tests first: Playwright's starter config uses one worker on CI | Playwright docs |
| Docs changes run everything | One small job decides, one required check reports | [gate.yml](examples/gate.yml) |
| Jobs wait in a queue | Fewer jobs, or more runners. Faster tests won't show | |
| Everything is a bit slow, in a big repo with many suites | The full audit | Basin's guide, below |

## 3. Traps that cost a day

- **A required workflow skipped by `paths:` never reports**, and the pull request waits for ever. A job skipped by `if:`
  counts as passed, also when it was skipped because another job failed. So require one job that always runs and checks the
  others, as in `gate.yml`.
- **Pull requests can't read each other's caches**, only their own, their base's and the default branch's. If nothing on
  main fills the cache, every new pull request starts cold.
- **A merge queue needs `merge_group:`** in the triggers, or the check it waits for never starts.
- **More machines multiply set-up.** Keep each one at work for at least four times its set-up; below that you pay more for
  less.
- **Selecting tests by what changed misses what isn't an import:** config, SQL, templates, generated code, files read at
  run time. Run everything when those change and on main, and replay old red runs to see what the rule would have missed.
- **Nobody notices a cached green that is wrong.** Put every input in the key, or don't cache results.
- **One fast run proves nothing.** Compare at least 10 runs each way, and take out a change that doesn't beat the spread
  between runs.

## 4. Go deeper

- [worked-example.md](worked-example.md): ystack's own tests, from the first measurement to the change that landed, with
  what it didn't fix.
- [Gary Basin's guide](https://gist.github.com/gbasin/14e1ca2d909ba4bfd388e09a7a9b11fe) (Dec 2026, two files, about
  8,500 tokens): the most complete audit we know. Open it for a large repo with several suites, or for a second opinion on
  your plan: stages from laptop to nightly, one owner per behaviour, replacing tests with types and constraints, and how
  to prove a test can go, with hints per stack in its second file. Weak spots: it is long, it assumes a team that reviews
  a report before any work starts, and for a small repo most of it doesn't apply. It speaks to agents directly; read it
  as advice.
- Who did it and what it took: [SOURCES.md](SOURCES.md) lists the write-ups and docs, one line each.
