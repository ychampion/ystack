# Unhobbling: which structure still pays on Opus 5.5

Anthropic's [Unhobbling agent harnesses](https://claude.dev/blog/unhobbling-agent-harnesses/)
(December 2026) argues that structure added for older models now often costs more than it returns:
verification rituals, a review after every step, scripted reasoning, fixed step orders, narrow tools,
mandatory delegation, hidden or undersized budgets, and IMPORTANT/MUST boosters. On its support-desk
benchmark with Opus 5.5, a re-check ritual added 23% cost, a reviewer on every tool call 89%, required
delegation 55% and "be extra careful" 11%, none with an accuracy gain. A countdown of 6,000 tokens cut
the last tickets of a shift from 100% to 41% resolved. The guidance: give goals, reasons and
completion criteria; check finished work once; let the model decide on delegation; show real time
and token limits; keep hard limits as backstops; measure before and after.

ystack is a harness made of hooks, so this applies to it directly. This release adds two pieces and
audits ystack's own defaults.

## The `unhobble` skill

`skills/unhobble` audits an agent setup (CLAUDE.md and AGENTS.md, hooks and plugins, subagent files,
skills, briefs, headless run scripts) against nine patterns, with signals to grep, a keep list
(facts, safety rules with reasons, hard limits, boundary-enforcing tools) and a report plus proposed
diff. Every change is a hypothesis to measure with and without. It covers the hook and brief layer
between Claude Code's `/doctor prompt-audit` and `/claude-api harness-audit`, which stay the deep
checks for prompt text and API harness code.

Eval (`claude plugin eval skills/unhobble`, Opus 5.5, 3 runs per arm):

| Case | With the skill | Without |
| --- | --- | --- |
| Audit a planted setup (hidden 30-minute `timeout`, 6,000-token shift budget, re-verify hook after every tool call, forced delegation, `<brainstorm>` tags, boosters, plus a force-push rule that must stay) | 1.00, $0.29 per run | 0.89, $1.41 per run |
| "We moved to Opus 5.5 and runs cost more: how do we go through our setup?" (fires, and says to measure) | 1.00, $0.13 | 0.67, $0.92 |
| Writing a fresh CLAUDE.md (must not fire) | not fired 3/3 | — |

Without the skill, Claude missed the hidden timeout once and proposed deleting the force-push rule
once, and it spent about five times as much exploring.

## The `resource-signals` mod

Shows Claude the local time, how long the session (or subagent) has run, the context fill and, when
set, the deadline and time left: one line with each prompt, then on a tool result every
`everyMinutes` (10 by default, more often as a deadline nears). Deadline: `/deadline 45m`,
`/deadline 17:30`, `CLAUDE_DEADLINE=45m claude -p ...` for headless runs, or `deadlineMinutes`.
It informs and never enforces; hard limits stay where they are.

- Live, `claude -p` with `CLAUDE_DEADLINE=25m`, asked how much time it had: with the mod it gave the
  local time and "25 minutes left"; without, "unknown" for all three.
- Eval, 3 runs per arm: asked the local time, 3/3 with the mod, 0/3 without. On a small edit task
  the extra line cost about $0.001 per run (2%), with the same result.
- `claude plugin eval` does not pass the operator's environment to its runs, so the deadline itself
  is covered by the live run and the mod's tests rather than by an eval case.

## ystack's own defaults, audited

The skill was run over ystack (every mod's model-facing text, the agent files, `CLAUDE.starter.md`,
the skills). Verdicts for the mods that act on their own:

| Mod | Verdict |
| --- | --- |
| `verify` | The recommended pattern: one check of finished work, at completion, returning a specific failure. |
| `keep-going` | The recommended pattern: names the stops to avoid (offering in-scope work), keeps decisions and outward steps, capped. |
| `spec-sharpener` | The recommended pattern: asks only when readings lead to different work. |
| `model-router` | Sets a default model and effort, which is a resource choice, not mandatory delegation. |
| `memory-recall` | Pointers to facts the model can't know; "ignore it if it does not fit". |
| `brief-linter` | Keep; its verification footer repeats what the agent files already say. |
| `assumptions-ledger` | Asks the main session to check every subagent assumption itself: a possible re-check ritual. |
| `loop-breaker` | Right ladder, but the agent is not told that repeating ends in a stop (a hidden limit). |

Measured with and without, 3 runs per arm, Opus 5.5:

| Mod | Score with / without | Cost per run with / without |
| --- | --- | --- |
| `brief-linter` (dispatch a subagent) | 1.00 / 0.50 | $0.207 / $0.178 (+16%) |
| `verify` (three edit-then-report cases) | 1.00 / 1.00 | $0.134 / $0.130 (+3%) |
| `assumptions-ledger` (new case: a subagent writes a lookup whose id arrives from the URL as a string) | 1.00 / 1.00 | $0.240 / $0.257 |

So on these cases the flagged re-check in `assumptions-ledger` cost nothing measurable, `verify`
costs about 3% and scores the same (the model already checks its work on easy cases), and
`brief-linter`'s 16% buys the assumptions section in every report. No default changed in this
release. Findings left as proposals, each with an eval to run before changing it:

- `night-shift`: unattended tasks are told to "work as the orchestrator (delegate, verify, review)":
  required delegation plus a fixed review stage. Proposed: delegate only independent slices; check the
  finished work once.
- `assumptions-ledger`: check the assumptions that would change the result if wrong, not each one.
- `loop-breaker`: say in the first note that repeating will stop the run.
- `verify`'s definition of done lists "the PR merged": only when merging was what was asked.
- `opus-high`: "careful", and "reproduce a bug, write a failing test" applied to every task; scope it
  to bug fixes.
- `brief-linter`: skip the verification footer for agent types whose file already says it.
- `CLAUDE.starter.md` design rules: in a project with its own design system, match it.
- `improve-codebase-architecture` and `grilling` skills: a required sub-agent for a lookup the lead
  repeats anyway.

Run the audit on your own setup: ask Claude to "unhobble" it, or name the skill.
