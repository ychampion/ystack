---
name: empirical-research
description: >-
  Answer "should we do this?" for a new ask, feature or idea in an existing project: check it against
  docs/PRINCIPLES.md, docs/GOALS.md and what the project and its skills already do, then run the
  smallest experiment that could prove it wrong, and return do, don't or not yet with the evidence. Use
  for "is this worth doing here", "someone asked for X, should we", "would Y actually help us", "try
  it before we commit". For facts from docs alone use `research`; for what to build next, `idea-scout`.
---

# Empirical research

An idea that sounds right gets built, and one that sounds odd gets dropped, both without a test. This
skill gives an ask the same treatment either way: does it fit what we decided, and what happens when we
try it.

## 1. Turn the ask into a claim

Write one sentence that could turn out false, with the decision it serves:

```
Claim: caching parsed files makes a second run at least 2x faster on our real repos.
Decides: whether to add a cache, and the invalidation bugs that come with it.
```

If the ask is a solution ("add Redis"), find the problem it is for and check that the problem exists
here, by measuring it if you can, before testing the solution. Ask the person only when two readings would lead to different tests.

## 2. Check it against what is already decided

Read `docs/PRINCIPLES.md` and `docs/GOALS.md`, or the project's own version of them. Then search the
code, `git log` with full messages, past research notes and closed PRs for the same thing already done,
tried or turned down; for an ask about how you work, the installed skills too. Write down:

- **Principles:** each one that applies, by number or source: supports, conflicts, or silent.
- **Goals:** the measure it should move, and the guard it could hurt. None: say so. That is a finding.
- **Already here:** what covers part of it today, with the path.

A page that is missing doesn't stop the work. Infer the two or three principles or goals that matter from
the repository, label them `inferred`, and offer `design-principles` or `project-goals` at the end.

A clear conflict with an agreed principle can settle it here, unless the ask is to change that principle.
So can an earlier answer, but only to the same ask, with the facts it gave still true. Then go to step 5.

## 3. Say what would change the answer, before trying the change

Start the note now, so the lines are on record before the result: where the project keeps such notes, else
`docs/research/<date>-<slug>.md`.

```
Yes if: second run is 2x faster or better on all three sample repos, and output is identical
No if:  under 1.3x on any of them
Between: not yet, and what we'd need to know
Test:   <the cheapest thing that can tell these apart, and its time limit, 30 minutes if none is given>
```

Pick the riskiest assumption, not the easiest to test. Use the project's own data and the command in
`docs/GOALS.md` when there is one.

## 4. Get the evidence

- **Run it when it can be run.** Work in a scratch copy or worktree, never in the person's files. Measure
  the current state first, then the change, with the same input and machine.
- **Repeat what varies**: at least three runs each, and report the spread. A difference inside the spread
  is no difference.
- **Look past the score.** Compare the actual outputs before and after, line by line. A total can stay the
  same, or go up, while single results get worse.
- **Try to break a good result.** Use the input most likely to defeat it: the largest, the empty, the odd
  one. Check that the test can fail at all.
- **Changed the idea after seeing it fail?** Re-run every check, and say it was tuned on this data.
- **Found something better on the way?** Give it its own yes/no lines and the same test if it is quick;
  otherwise name it as the next thing to test. Then test the ask again on top of it: often little is left
  to gain.
- **Read what can't be run** at its source (docs, source code, the issue itself), and give the link.
- **Stop at the time limit** and report what is known.

Paid services, production, real users' data and anything others would see need the person's yes first.

Label every line of evidence: `measured` (you ran it, with the command), `read` (with the link or path),
or `inferred`. An inference never decides alone.

## 5. Answer

Lead with the decision in the chat: do, do a smaller version, don't, or not yet.

```
Don't add the cache. Second runs got 1.1x faster, not 2x: parsing is 9% of the time.
Fits: conflicts with P3 (no hidden state). Goal: G2, run time, would move about 1%.
Gets worse: a stale result after a branch switch, 1 in 20 runs.
Instead: the time is in git calls; batching them gave 3.4x in the same test.
How sure: three repos, all under 2,000 files.
Would change my mind: a repo where parsing is over half the run.
```

Finish the note: the evidence with its labels, commands and raw numbers, the answer, what would reopen it,
the date and the commit it ran on. Keep the change you recommend as a patch beside it, and any test script
the numbers came from. Then delete the scratch copy. Leave the note uncommitted unless the person has you commit.

Then, whichever fits:

- **Do**, and its kind is listed under **Agents may decide alone**: carry on if the person asked for the
  work, not only the answer. Otherwise recommend, and wait. If it is under **Ask first**, bring what that
  line asks for, such as a before and after.
- **The evidence contradicts a principle or goal**: show both and propose the edit. The person decides;
  the page stays as it is until then.
- **Not yet**: name the one missing fact and the cheapest way to get it.

## Rules

- Changing the yes/no lines after seeing the result means a new test, and the note says so.
- A test too small to tell is "not yet", never "no". A yes from a small test says how small.
- Someone important wanting it, or everyone else having it, is a reason to test it, not evidence.
