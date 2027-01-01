---
name: land
description: >-
  Put a finished change into the main branch yourself, without a pull request: one review, a queue, the
  checks, then one commit. Use for "land this", "ship it without a PR", "no more pull requests", "let
  agents merge their own work", or when the repo has a `.land.json`.
---

# Land

`scripts/land.mjs` in this folder does the mechanics; you decide what the change needs. Below, `land` stands for
`node <this folder>/scripts/land.mjs`. Without arguments it prints every option.

It works only where the main branch has a `.land.json`. No file there: use the repo's usual way, or see "Turn it on".

## A change, start to end

1. `land start <name>` makes a worktree from the newest main. Work and commit there. Already on a branch of your own
   in a clean worktree: stay.
2. Try the change yourself, then `land go`. It can take as long as the tests and the queue do, so run it in the
   background if your tool calls time out.
3. Exit 3 means the review comes first. Start the one subagent it asks for, on your own model, with only the line it
   prints. Then the same command again. A reviewer set with `land reviewer` runs by itself.
4. Findings are claims. Check each by running code or reading the path. Fix what is real, commit, and run it again
   with `--answer "<what you did about each>"`. Say why when you reject one.
5. "Landed" is done. From the main checkout, `land tidy` removes the worktree.

## What to skip

You know what you built, so you decide. `--skip <names> --why "<one line>"`; the reason goes into the commit.

| The change | Skip |
| --- | --- |
| Wording, comments, a link | `all` |
| Docs with commands or numbers in them | the tests, not the review |
| Tests only, or a rename the compiler checks | `review` |
| Behaviour, however small the diff | nothing |
| Sign-in, permissions, deleting, money, guards, anything many people run | nothing |

Unsure which row it is: skip nothing.

## When a check fails

You have two runs. Read the output and choose:

- **Your change broke it:** fix the cause, run that one check yourself until it passes, then the second `land go`.
- **It has nothing to do with your change:** it fails on main too, or the machine was at fault. `--skip <check> --why
  "<how you know>"`, and tell the person.
- **You can't fix it now:** `land park "<what is left>"`. It is pushed as `parked/<name>` for someone to go on with.
- **It isn't worth it:** `land drop "<why>"`.

Don't start over under a new name to get more runs.

## What stays with the person

- A test that would check less, and any change to `.land.json` or the CI workflow. `land` refuses these. Park it and
  say which and why.
- What can't be undone by a revert: releases, publishing, deleting data, making something public. Landing isn't a yes
  to any of them.
- Other people's pull requests. `land` is for your own work.

In your last message say what landed, with its commit, and what you skipped, parked or dropped.

## Turn it on

The person puts `.land.json` on main, since it decides what gets in unseen:

```json
{ "checks": { "tests": "npm test" }, "ci": "test.yml", "always": ["src/auth/**"] }
```

- `checks`: commands run in the worktree. `ci`: a GitHub Actions workflow that runs on push to `land/**`; it gets the
  exact commit first, and only that commit goes to main. One of the two is enough.
- `always`: paths where nothing may be skipped. `minutes`: longest run of one check, 30 if left out.

Who reviews is set per computer: `land reviewer neon` (also `same`, `claude:<model>`, `codex:<model>`, `agy:<model>`,
`command: <any program>`). `same`, a fresh session on the model that did the work, is the default. With another
provider the diff and the changed files go to that provider, with known key formats masked and key files left out;
Neon uses the settings and skip list of `cross-audit`.
