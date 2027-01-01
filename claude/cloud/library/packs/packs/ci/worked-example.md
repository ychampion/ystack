# Worked example: ystack's own tests

A public repo whose agents land changes themselves, so each landing waits for the whole workflow: 10 jobs on three
systems.

## Measured first

`ci-times.mjs test.yml`, 38 finished runs, December 28 to January 1:

```text
People wait 6m47s (median), 7m14s (1 in 10). A run uses 15m35s of machine time. 2 failed, 0 were run again.
Start with "setup (windows-latest)": last to finish in 38 of 38 runs, and without it the wait is 4m28s shorter.

  median  1 in 10  queue  setup  last  failed  job
   6m45s    7m11s     3s    11s    38          setup (windows-latest)
   2m20s    2m32s     3s    20s                land (windows-latest)
   1m56s    2m28s     3s    25s                mods (windows-latest)
```

What that rules out, before anyone reads a line of code:

- **Caching:** set-up is 11 seconds of 6m45s.
- **More machines, or faster other jobs:** they were all done at 2m20s and the wait wouldn't move.
- **A queue:** jobs start within 3 to 7 seconds.

## One step, one cause

The job is a single script. With a time printed per section, one of them took 189 to 244 seconds: it installed 65 folders
for three agents, one after another in one process, and starting programs is slow on Windows. The same script takes 19
seconds on Linux, so nobody saw it there.

## The change

Each agent's install got its own process and its own home folder, and the three ran side by side. It was 21 lines in one
test file. Every check stayed, and now says which agent it is about.

| | Runs | The wait |
| --- | --- | --- |
| Before | 38 | 6m47s |
| After | 10 | 4m32s |

A third less waiting. Ten runs is few, but the gap is far outside the spread: before, one run in ten was slower than 7m14s;
after, slower than 5m14s. Machine time stayed at 15m35s, because the same work is done, only side by side.

## What it didn't fix

- It is still the last job in 8 of the 10 runs, now by only 1m08s. Halving it again would save about a minute, not two.
- A second Windows job now finishes last at times: its own tests grew the same evening. Whatever you fix, measure again
  before choosing the next thing, since the order changes.
- The workflow runs again on main after a landing that already passed on the same commit. That costs machine time but
  nobody waits for it, and it catches two landings that clash, so it stayed.

## What to copy

The order: last job to finish, then its longest step, then the cause inside that step. Each look made the next one smaller,
and the fix came without a cache, a new service or a bigger runner.
