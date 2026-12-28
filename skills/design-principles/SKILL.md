---
name: design-principles
description: >-
  Write docs/PRINCIPLES.md: the few durable rules this project makes its decisions by, taken from
  choices already made and confirmed by the person one at a time, then tested by predicting past
  decisions from the page alone. Use for "write our design principles", "how do we decide things
  here", "so agents can decide without me", or to add a principle after the person overrules a choice.
  For the look of a page use `taste`; for measures of success, `project-goals`.
---

# Design principles

An agent that has only the code can copy what a project does. It can't tell which of those choices was
on purpose. Principles say so, and settle the next decision the same way without asking the person.

## What counts as one

A line earns its place when all three hold:

- **It decides something.** Two sensible options are on the table and it picks one.
- **It costs something.** It names what the project gives up. "Write clean code" has no opposite anyone
  would choose, so it settles nothing.
- **It lasts.** It would survive a rewrite. A library version or a folder name goes in CLAUDE.md; a
  single hard-to-reverse choice goes in a decision record (`domain-modeling`).

## 1. Collect decisions, not opinions

Read what already shows a choice: `git log` with full messages (reverts and declined requests first),
closed PRs and their reasons, decision records, the README, CLAUDE.md or AGENTS.md, comments that say
why, and what the person corrected in this conversation. Write each privately as: *chose X over Y,
because Z, source*. Check that the code still does it.

With under five, there is little history to draw on: put three to five concrete choices the project will
face soon to the person in step 3, and build from the answers.

Done when each decision has a source you opened. If there are more than about twelve, set five aside now
for step 5.

## 2. Draft

Group decisions that pull the same way. Two or more make a candidate. A single one can be a candidate
too, marked `one decision so far`: it may have been a one-off. Nine at most, and three good ones are
enough. Order them by which should win when two clash ("ship fast", "never lose data"); the person
confirms the order last.

## 3. Confirm, one at a time

One question per message, the candidate that would change most future work first, with the decisions
behind it, so "yes" is an answer:

```
P2? When a sync can't tell which copy is newer, keep both and ask, even though it means an extra
prompt. You did this in 4f1c2aa and turned down last-write-wins in PR 31. A rule, or just those cases?
```

Use the person's wording where they correct yours. Stop when they do, or when a new answer changes
nothing on the page.

**If nobody is there to answer**, write the page with every candidate under **Proposed**, in the full
format, and head it `Draft, not agreed yet`. Skip steps 5 and 6. Say first that agents can't decide from
it yet, then list the candidates and ask about the first.

## 4. Write docs/PRINCIPLES.md

Follow the project's own place for such a page if it has one. Under 80 lines:

```markdown
# Principles

_How we decide here. Agreed with <who>, <date>. When two apply, the higher one wins._

## P1. <the rule in a few words>
When <situation>, choose <X> over <Y>, even though it costs <Z>.
Why: <one line>. Seen in: <commit, PR or decision>.
Not for: <where it stops, if anywhere>.

## Agents may decide alone
- <kind of decision>, by <P1, P3>

## Ask first
- <kind of decision>: <why>

## Proposed
_Not agreed. Use these to frame a question, never to settle one._
### P4. <same format as above>
```

- Numbers are names: other pages point to them. Never reuse one, even of a candidate turned down.
- Only the person moves a line out of **Proposed** or adds one to **Agents may decide alone**.

## 5. Test the page

Take 5-10 decisions the page was not written from: the ones set aside in step 1, or, in a young project,
choices it will face soon, which the person answers first. Give a fresh subagent only the agreed part of
the page and each situation with its options, never the outcome or access to the repository. It answers
with an option and the principle that settles it, or "the page doesn't say". You have seen the answers,
so don't score yourself: with no subagent, say the page is untested.

| Result | Do |
| --- | --- |
| Same choice, for the stated reason | nothing |
| Different choice | show the person both; the principle or the old decision is wrong |
| The page doesn't say | a gap: ask, or list that kind under **Ask first** |

Report it as "7 of 9 matched, 1 differed, 1 not covered". Suggest a kind of decision for **Agents may
decide alone** only when its cases matched.

## 6. Hook it up and keep it true

Once something is agreed, offer one line for CLAUDE.md or AGENTS.md, and add it on a yes:
`Decisions: read docs/PRINCIPLES.md before choosing between approaches, and name the principle you used.`

Later, when the person overrules a choice, ask whether it was the case or the rule. If it was the rule,
change that principle, add the decision to its "Seen in", and re-run step 5 on the cases it touches.
