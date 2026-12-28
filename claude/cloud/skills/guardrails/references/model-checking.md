# Model checking a flow with TLA+ and PlusCal

Use it when several actors or steps interleave and the flow makes a safety promise. Tests try the orders
you thought of; TLC, the model checker, tries every order up to the bounds you set and prints the shortest
trace that breaks the promise.

## Set up

- Java 11 or newer, and `tla2tools.jar` from the TLA+ releases on GitHub (tlaplus/tlaplus).
- Optional: the TLA+ extension for VS Code, which runs the same tools from the editor.

## The worked example: `../recipes/tla/MergeGate.tla`

Three processes, written in PlusCal (a pseudo-code that translates to TLA+):

- **Pusher** pushes up to `MaxPush` commits; each may be good or bad (`either ... or skip` makes TLC try both).
- **CI** picks the head commit, tests it, and reports `[sha, green]` later. Pick and report are separate
  steps (labels), so a push can land between them. That gap is the real-world race.
- **Merger** waits for green and merges the head. With `CheckSha = TRUE` it also requires that the green
  report is for the current head.

The promise, as an invariant: `OnlyCheckedMerged == merged # 0 => merged \in good`.

Run it:

```bash
cd recipes/tla
java -cp tla2tools.jar pcal.trans -nocfg MergeGate.tla                        # PlusCal -> TLA+, after editing the algorithm
java -cp tla2tools.jar tlc2.TLC -config MergeGateBuggy.cfg MergeGate.tla      # CheckSha = FALSE
java -cp tla2tools.jar tlc2.TLC -config MergeGate.cfg MergeGate.tla           # CheckSha = TRUE
```

The buggy run exits 12 with "Invariant OnlyCheckedMerged is violated" and a 5-state trace: CI picks
commit 1, the pusher pushes bad commit 2, CI reports green for 1, the merger sees green and merges head 2.
The fixed run checks 424 distinct states and exits 0.

Back in code, the invariant becomes the merge command: `gh pr merge --match-head-commit <sha>`, where
`<sha>` is the commit the green checks ran on, so the merge fails if the head moved.

`pcal.trans` rewrites the `.cfg` next to the file unless you pass `-nocfg`. Commit the translated file,
so readers and CI need only TLC; `tests/guardrails.test.sh` checks the translation is current.

## Writing your own, step by step

1. **Write the promise in one sentence a user would agree with:** "a payment is captured at most once",
   "an approval answers only the question it showed".
2. **List the actors** (processes) and the shared state they read and write. Leave out everything else:
   no UI, no payloads, no real IDs. Numbers 1, 2, 3 stand in for commits, requests or users.
3. **Cut each actor into atomic steps** (labels). One label is one thing that happens without anything
   in between in the real system: one database transaction, one API call. When unsure, split: a model
   with too few labels hides the race you are looking for.
4. **Model the failures you worry about** as choices: `either` succeed `or` crash; a message delivered,
   duplicated or lost; a retry after a timeout.
5. **Write the promise as an invariant** over the variables, and put it in `define`.
6. **Bound it small:** 2 or 3 actors, 3 or 4 steps each. Most bugs show up at the smallest bounds.
7. **Run the broken version first.** Write the model the way the code works now (or the naive way) and
   make sure TLC finds the bug. A model that can't fail proves nothing.
8. **Fix the model, rerun, and carry the fix back:** each guard you added to the model (`await`
   conditions, compare-and-set) names a check the code must make. Add a test for the trace TLC printed.
9. **Commit the model next to the code**, with the bad and good `.cfg` files, and run both in CI.

## Reading a TLC trace

Each state lists every variable; the line above it names the step that ran. Read it as a story: which
actor moved, and what it saw. The last state breaks the invariant. The step before it is usually the
check that read stale state.

## When not to

CRUD, layouts, pure functions and single-threaded code with no retries: property tests and example
tests cover those for less. Liveness ("it eventually finishes") needs fairness and temporal properties;
start with safety invariants and add liveness only when hangs are the real risk.
