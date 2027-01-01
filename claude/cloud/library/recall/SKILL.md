---
name: recall
description: >-
  Rebuild where work on something stands from the repo and its notes, check it against the live code, and
  return a short current-state brief. Use for "where did I leave off", "recall my work on X", "catch me
  up", "what was I doing in this repo", "status of X", or at the start of a session that continues earlier
  work.
---

# Recall

After a break, a restart or a new session, the state of a piece of work is scattered: some in git,
some in pull requests, some in a handoff note. This skill gathers it, checks it against what's
actually in the repo now, and hands back one brief.

## Sources, cheapest first

1. **The repo, live.** `git status`, `git stash list`, current branch, `git log --oneline -15`,
   branches touched in the last two weeks (`git for-each-ref --sort=-committerdate refs/heads`), and
   open pull requests (`gh pr list --author @me` when GitHub's CLI is set up).
2. **Notes the work left behind.** Handoff files (ystack's `context-meter` writes them to
   `~/.claude/plans/<project>-handoff.md`), `TODO`, `CHANGELOG` "Unreleased", `docs/HANDOFF*`, plan
   files in the repo.

## Check before you trust

A note records what somebody said, not what's true now. Before the brief states something:

- "done" or "merged": confirm the commit or PR exists and is where it was said to be;
- "tests pass": run them, or mark the claim as unverified;
- a file was changed: confirm the change is in the working tree or a commit;
- a background job or agent was running: assume it's gone unless you can see it.

Mark anything you couldn't confirm. Old state presented as current is worse than no state.

## The brief

```
# <topic>: where it stands (<date>)

Goal: <one line, in the user's words if possible>
Done (verified): <items, each with the commit, PR or command that shows it>
In flight: <uncommitted changes, open PRs, branches, with paths>
Broken or failing: <errors and failing tests, quoted>
Unverified (from notes only): <claims you couldn't confirm>
Waiting on the user: <decisions, approvals, logins>
Next step: <the one concrete thing to do first>
Sources: <the notes and commands this came from>
```

Keep it under 40 lines. If the user named a topic, leave out unrelated work in the same repo.

## Rules

- The live repo beats notes when they disagree. Say which one you trusted.
- Quote errors word for word; don't paraphrase them.
- Don't resume the work on your own after the brief. Show it and let the user pick the next step,
  unless they asked you to carry on.
