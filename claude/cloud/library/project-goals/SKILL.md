---
name: project-goals
description: >-
  Write docs/GOALS.md: how to tell whether the project and each of its parts is succeeding, with one
  measure per part, the command that produces it, today's number, a target and what must not get worse.
  Run again later, it re-measures and shows what moved. Use for "what does success look like", "define
  goals or metrics for this project", "how do we know this part works", "are we getting closer". For
  the rules behind choices, use `design-principles`; to move one number, `perf-loop` or `chores`.
---

# Project goals

"Make it better" gives an agent nothing to check its work against. A goal with a number, and the command
that prints the number, lets it tell progress from activity without asking.

If `docs/GOALS.md` exists, go to **Re-measure** below unless the person wants the goals changed.

## 1. Read first

Read the README, PRODUCT.md and `docs/PRINCIPLES.md` if present, `git log` with full messages (reverts and
declined requests say what the person won't trade away), the entry points, tests, benchmarks, CI and any
analytics or logs you can reach. List privately:

- who the project is for and what they can do once it works,
- the parts it is made of: things that can fail on their own (importer, search, billing), not folders,
- every number the project can already produce, with the command.

## 2. Agree the outcome

Ask, one question per message, each with your best guess so "yes" is an answer:

1. **The outcome.** What is true for the user when this succeeds? One sentence, no feature names.
2. **The measure.** Which one to three numbers would convince the person?
3. **The order.** When two goals pull apart, which wins?
4. **Not a goal.** What would an agent wrongly spend a week on here?

If nobody is there to answer, carry on with your guesses, mark each `proposed`, head the page `Draft, not
agreed yet`, and end with the questions as one numbered list.

## 3. Give each part a measure

For each part, finish the sentence: *if this part got worse, the outcome would suffer because...* A part
with no ending needs no goal; leave it out and say so. Then choose one measure that:

- **moves when users are better off**, not when more work was done (searches that find something, not
  searches built),
- **comes from a command or query** that anyone can run again,
- **has a guard**: what someone could wreck to improve it. "Import time under 5 s" needs "no rows
  dropped" beside it, with its own command.

## 4. Run every measure

Run each command now and write down what it printed. For a timing or anything else that varies, put the
repeats in the command itself (three or more) and record the middle value and the spread. A number you
didn't produce or read at its source doesn't go on the page.

**Check that each one can move.** In a scratch copy, break the thing a guard protects, or fix one obvious
miss, and run it again. A command that prints the same either way measures nothing.

Commands leave the project's data as they found it. One that needs more than a line or two becomes a
script beside the project's other scripts; ask before adding it if the person wanted only the page.

If a measure can't be produced yet, write `not measured` and the smallest step that would produce it.
Offer to do that step; a missing measure for the outcome itself comes first.

Targets come from the person, their own written words included, or from a limit you can name (a paid tier,
a timeout). Otherwise write `open`, with what you saw is reachable: `open (18/20 with titles searched)`.

## 5. Write docs/GOALS.md

Under 80 lines:

```markdown
# Goals

_Agreed with <who>, <date>._

**Outcome:** <who can do what, one sentence>
**When goals clash:** <first> over <second> over <third>

| Part | Its job in the outcome | Measure | Now | Target | Must not get worse |
| --- | --- | --- | --- | --- | --- |
| Whole project | | G1: <measure> | <n> | <n> | A: <guard> |
| <part> | <one line> | G2: <measure> | <n> | <n or open> | B: <guard> |

No goal of their own: <parts left out, and why>

## How to measure
- G1: `<command>`, <what to read from its output>, <machine or data it ran on>
- A: `<command>`, <what it prints when all is well>

## Not goals
- <tempting thing>: <why not>

## History
- <date> <commit>: G1 <n>, G2 <n>, guards A-B ok
```

Numbers and letters are names: never reuse one. Mark anything the person hasn't confirmed `proposed`.

Once it is agreed, offer one line for CLAUDE.md or AGENTS.md, and add it on a yes:
`Goals: docs/GOALS.md says how success is measured. Name the goal a change moves, and re-run its command.`

## Re-measure

1. Run every command under **How to measure** as written. If one no longer runs, say so and fix the
   command, never the number. For a timing, "usual spread" is the range across History; if today falls
   outside it, time the old commit on this machine too.
2. Update **Now** and add one line to **History**, unless neither code nor data has changed since the last
   one.
3. Report what moved beyond its usual spread, any guard that got worse, and the part furthest from its
   target. Name the cases that still fail. When a measure is nearly at its best, say it needs new cases.
   When a number moved for a reason that helps no user, the measure is wrong: propose a better one.
4. If anything is still `proposed`, ask about the first one.

Targets and goals change only with the person's word. The bracketed note on an open target is yours to
refresh.
