# How to run coding agents well

This is the opinionated part of ystack: how to hand coding agents real work and walk away, and what ystack does to make that safe and cheap. It has five pillars: using agents, prompting, memory, writing skills, and eval loops. It ends with what agents can't decide for you.

Every number here comes from a write-up in this repo. Most come from one heavy user's Claude Code logs ([long-sessions.md](long-sessions.md), [settings.md](settings.md)). Treat them as one setup's results, and measure your own with `/ystack-stats` or `python claude/tools/usage-report.py --days 14`.

One fact sits under almost everything below: **every API call re-reads the whole conversation.** A turn that edits five files is five or more calls, and each one sends everything said so far. The prompt cache makes re-reads cheaper (0.1× a normal input token), but a call at 300k still costs five times a call at 60k for the same work. Most advice on cost is advice on context size.

## 1. Using agents well

**Principle.** An agent's cost comes from how big its context is and how long it lives, not from how many agents you start. Delegate work that is sizeable and can run on its own; do small things yourself. Give each agent one slice of work with a clear end, then let it finish.

**Practice.**

- The main session keeps the goal, the plan and the edits that build on each other. It starts an agent on its own for four things: a side job that would pull it off the task, noisy digging where only the answer matters, one review by fresh eyes of a risky change, and separate slices that need little from each other.
- Do the work in the main session when it takes a handful of tool calls or the steps share the same context.
- Up to 4 subagents at once without asking; more when the person names a number. `model-router` holds the limit.
- One agent, one slice, with a DONE line, sized to finish before its first compaction. Give the next slice to a fresh agent with a short handoff (state, files, what's verified), not a message to the old one.
- Message only an agent that is still running or finished in the last few minutes. A finished subagent's cache lapses after 5 minutes, so a late message rewrites its whole context.
- A finished agent is not a reason to start another. Follow the plan; if the next step isn't in it, stop and report.
- Pick effort by the kind of work, not its size. Medium builds whole features from a clear spec. High is for edge-case work: unknown bugs, security, concurrency, storage, parsers, numeric code, and reviews of that code. A fast model does lookups and returns pointers and quotes, never conclusions.
- Use background subagents, not agent teams. Each teammate's idle ping re-reads the lead's whole context.
- Inside an agent, wait on slow jobs in slices under 4 minutes, one wait per message.
- Parallel agents in one repo work in separate worktrees, and are told when they touch the same file.

**The numbers.**

| Measured | Result | Source |
| --- | --- | --- |
| Share of all usage made by subagents | 73% | long-sessions.md |
| Two orchestrator sessions, one week | 83% of usage; their agents lived 21 to 48 hours near 200k context and kept getting new work by message | README.md |
| One day where 40 of 52 subagents ran at high effort, mostly builds and fix rounds | high effort made 59% of that day's usage | settings.md |
| 30-day study of 770 subagents | 56% of high-effort spend went to builds, fix rounds and known-cause fixes, with the same redo rate at either tier | settings.md |
| Blind review test, same code and brief | medium caught 3 of 5 known bugs in 12 minutes; high caught 2 of 5 in 24 (one test, not proof) | settings.md |
| Agent-team idle pings, one 9-day session | 360 pings, 32% of the session's usage, no new work in them | long-sessions.md |
| Subagents blocking on one long wait, one week | 6% of all usage; switching subagents to the 1-hour cache came out 2% worse | long-sessions.md |
| Sessions that hit merge conflicts in six weeks | 35 of 40 were subagents | CHANGELOG.md |

**What others found in 2026.** Anthropic's [October article](https://claude.com/blog/building-agents-when-to-fold-subagents-into-your-main-agent-loop) says a single loop with skills often beat a design split into subagents on quality, and often on cost and latency, across several enterprise deployments. It keeps subagents for context bloat, for parallel tasks whose context can be thrown away, and for verification, and says to divide by context rather than by job title. A Codex developer at OpenAI [puts the useful number at two](https://the-decoder.com/ai-agent-swarms-are-a-massive-waste-of-tokens-with-zero-quality-gain-says-openai-codex-developer/): beyond that, agents mostly check each other's work. [The Orchestrator's Tax](https://martinfowler.com/articles/orchestrator-tax.html) (one session, no token counts) argues that the point of an agent is what it keeps out of the main context, not the time it saves.

**In ystack.** [`model-router`](../mods/model-router) gives every subagent the model and effort for its kind of work. [`lanes`](../mods/lanes) warns parallel sessions and subagents before they change the same file. `./setup --agents` installs the `opus-medium`, `opus-high` and `haiku-max` agent types ([`agents/`](../agents/)). The "Orchestrating subagents" and "Delegate by effort" sections of [`CLAUDE.starter.md`](../CLAUDE.starter.md) hold the rules. For trying several approaches at once on purpose, see the [`arena`](../../skills/arena) skill. Mod list: [Delegation](../README.md#delegation) and [Long sessions](../README.md#long-sessions).

## 2. Prompting: briefs, specs, rules, context

**Principle.** An agent knows only what is in its context. A brief is the whole world for a subagent; a rules file is read on every turn. Ambiguity is fixed by a better brief, never by more effort: higher effort mostly cuts missed cases, barely moves wrong calls, and makes more assumptions on your behalf.

**Practice.**

- **Spec first when the request is open.** A large, vague request goes wrong in the most expensive way: the agent builds the wrong thing well. Ask a few pointed questions before starting.
- **Every brief says:** the objective and why; paths to read and what's already ruled out; what DONE means, checkably ("`bun test` passes and `GET /x` returns 200"); the exact verification command; limits, including a stop rule ("after 3 failed fix cycles on the same problem, stop and report"); and where long output goes (a file, with the path and a short summary in the report). Every report ends with "Assumptions I made".
- **Name the skills a slice needs** in the brief (a `Skills:` line with the SKILL.md path, or `Skills: none`). Lean subagents don't see the full skill list, so the orchestrator picks for them, again for each slice.
- **Give a reviewer the code and what it should do, not your conclusion.** A reviewer handed a hypothesis tends to confirm it.
- **CLAUDE.md holds only rules the agent would get wrong without them.** Each rule: the instruction, the exact command or path, and a short why. Move anything used rarely into a referenced file with a trigger line. Replace "be thorough" with the check that would prove it.
- **Keep the context lean.** Auto-compact the main model around 400k on a 1M window and subagents around 250k. When a phase ends on a big context, hand off to a fresh one; never reset mid-task. Read narrowly: search, offsets, log tails.

**The numbers.**

| Measured | Result | Source |
| --- | --- | --- |
| When auto-compaction fired on a 400k window | 365k median: sessions spent their most expensive calls just before it | long-sessions.md |
| Six sessions running 31 to 219 hours | 91% of all usage; five of them sat near 367k | long-sessions.md |
| Context right after a compaction / after a handoff | about 100k / about 30-40k | long-sessions.md |
| Replay of 14 days: handoff at 252k, subagents compact at 250k | 1,902M to 1,611M input-token equivalents, about 15% less | long-sessions.md |
| Long subagents replayed with compaction at 250k instead of 400k | 26% fewer context re-reads | long-sessions.md |
| An orchestrator on a second model without a compaction setting | grew to 968k; two-thirds of its usage came from calls above 400k | settings.md |
| Logged usage while the rules went in, about 248,000 calls | per call 51.8k to 31.4k (-39%, the firm number); per active hour 38.4M to 8.3M (-78%, the upper end); median context 375k to 189k | long-sessions.md |
| Dropping the skill and agent listings from subagents | starting context 40.1k to 21.3k tokens, on every call | settings.md |
| Shortening the skill listing and loading unused tools on demand | every call 59,247 to 48,663 tokens; Claude still named the same skill for four tasks | CHANGELOG.md |
| Text all the installed mods add to prompts | 0.3% of context tokens | long-sessions.md |

The before-and-after also shows that writing the rules down did most of the work: from the "rules in CLAUDE.md only" period to the "rules enforced by mods" period, per hour fell another 40% and per call another 10%.

**In ystack.** [`spec-sharpener`](../mods/spec-sharpener) asks 3-4 pointed questions on a large, open-ended build. [`brief-linter`](../mods/brief-linter) adds whatever a subagent brief is missing: a real check, long output to a file, a loop cap, "Assumptions I made". [`context-meter`](../mods/context-meter) hands off or compacts between turns at the right moments; `/handoff` and `/ctx` by hand. [`prompt-diet`](../mods/prompt-diet) and [`output-diet`](../mods/output-diet) shrink what every turn sends and what Claude reads. [`ystack-setup`](../mods/ystack-setup) applies the compaction windows and lean agent files. The [`agent-writing`](../../skills/agent-writing) skill covers briefs and rules files; [`writing-for-agents`](../../skills/writing-for-agents) is the full style reference. Background: [long-sessions.md](long-sessions.md), [settings.md](settings.md), [building-with-agents.md](building-with-agents.md).

## 3. Memory

**Principle.** Agents forget in three different ways, and each needs its own fix. A new session starts without what past sessions learned. A compaction keeps a summary, and the exact wording of a rule can fall out of it. A break or a crash scatters the state of half-done work across git, notes and old transcripts. Keep facts, rules and work state in separate places, and check recalled state against the live repo before trusting it.

**Practice.**

- **Facts for future sessions go in memory notes**, one fact each, scoped to the project where it applies. A note is recalled when it matters, not loaded into every turn.
- **Exact rules that must survive compaction get pinned**, word for word. Memory holds facts; pins hold rules.
- **Work state goes in a handoff file** at the end of a phase: goal, state, what's running, what's waiting on you, decisions, next steps, key files. It's a file, so it survives a crash and you can edit it.
- **On return, rebuild state from the repo first**, then notes, then transcripts. A transcript records what an agent said, not what's true now: confirm "merged" against git, re-run "tests pass", and mark what you couldn't confirm.
- **Prefer the current project's lessons.** A note from another project should match only on strong evidence, such as a specific error code.
- **After a hard debugging session, save what was learned** as a skill or note while the details are fresh.

**The numbers.**

| Measured | Result | Source |
| --- | --- | --- |
| Error recall replayed on 1,900 real tool errors from three weeks | recalls from other projects fell from 471 to 2; recalls from the session's own project, general notes and skills rose from 361 to 419 | CHANGELOG.md |
| Sample of the dropped cross-project recalls | 17 in 18 were unrelated | CHANGELOG.md |
| What a handoff keeps compared with a compaction | about 30-40k against about 100k, and it survives a crash | long-sessions.md |

**In ystack.** [`memory-recall`](../mods/memory-recall) points Claude at the note or skill that matches a failing tool call. [`pin`](../mods/pin) keeps a rule word for word through compaction, resume, fork and rewind. [`context-meter`](../mods/context-meter) writes handoff files. [`auto-claudeception`](../mods/auto-claudeception) suggests saving a debugging lesson as a skill. [`code-threads`](../mods/code-threads) traces a line of code back to the conversation that wrote it (`/why <file:line>`). The [`recall`](../../skills/recall) skill rebuilds "where did I leave off" from the repo, notes and transcripts. Mod list: [Learning](../README.md#learning).

## 4. Writing your own skills

**Principle.** A skill is advice the agent loads when a task matches its description. The description is always in context and decides when the skill fires; the body loads only then. Write little, and make each line something the agent can do or check. A rule you need every time, whether the model remembers it or not, belongs in code: a mod or a hook, not a skill.

**Practice.**

- **Name:** short, lowercase, hyphenated, a word the user would say.
- **Description is the trigger.** One sentence on what it does, then "Use for" with the phrases people really type. One phrase per distinct case; drop synonyms.
- **Body:** when it applies and when to skip it, numbered steps, rules, output format. Every step ends on something checkable ("the test fails for the right reason", not "understand the bug").
- **Budget:** 40-150 lines. Push rare branches and long reference into a sibling file, with a pointer that says when to read it.
- **State the behaviour you want, not the one you don't.** A ban puts the banned thing in context. Keep prohibitions for real hard limits, and pair each with the positive target.
- **Cut** quality adjectives, shouting, restated defaults, background the agent can't act on, and duplicates.
- **Try it once** on a small real task with a fresh agent, watch where it goes wrong, and fix that line.
- **Write the lessons down when they're fresh.** The best skills are fixes learned the hard way, written so the next agent recognises the symptom.

**The numbers.** The skill listing has a cost too: on one setup, `prompt-diet` shortening it to names only took 7.7k tokens off every call, and Claude still picked the right skill each time, sometimes after one `find_skill` call (CHANGELOG.md). In two weeks of logs, about 500 subagents loaded a skill 14 times (settings.md), which is why lean subagents get their skills named in the brief instead of carrying the full listing.

**In ystack.** The [`agent-writing`](../../skills/agent-writing) skill is the short guide with a pre-ship checklist; [`writing-for-agents`](../../skills/writing-for-agents) is the full reference (context pointers, information hierarchy, completion criteria, pruning). The `self-learning` plugin's `/learn <topic>` writes a skill from a technology's official docs. [`auto-claudeception`](../mods/auto-claudeception) suggests a skill after a "turns out" fix. The "Agent operations" skills in [skills/README.md](../../skills/README.md) are examples of lessons written as skills. `./setup` installs any new folder under `skills/` for every supported agent.

## 5. Eval loops

**Principle.** Opinions about prompts, skills and settings are cheap and often wrong. Measure, change one thing, measure again, and keep the change only if it beats the noise and quality holds. A grader that doesn't agree with your own judgment makes every later number a lie, so check the grader first.

**Practice.**

- **Set the target and the measurement before changing anything.** No target, no stopping point.
- **Change one thing per measurement.** Two changes at once tell you nothing about either.
- **Check what code can check with code** (tests pass, valid output, length, a banned word). Use a model grader only for judgment calls.
- **Build a grader that agrees with you:** about 20 real runs, a quarter held out, your own pass/fail labels with one line of why, a rubric of 3-6 binary criteria. Fix disagreements one at a time until about 90% agreement or 3 rounds, then check once on the held-out set. Binary verdicts agree far better than 1-10 scores.
- **Replay real logs instead of guessing.** Change only the rule under test, keep everything else as it happened, and compare.
- **Check quality next to cost.** A cheaper setting that makes the agent pick the wrong tool is not a saving.
- **Turn every review finding into a check** that catches its whole bug class, so the loop gets stronger each round.

**How ystack's own mods are evaluated.** Each mod is run through `claude plugin eval` on the same cases with the mod installed and without it. The delta is what the mod is worth:

| Mod | Cases | Pass rate with | Without | Delta |
| --- | --- | --- | --- | --- |
| [`brief-linter`](../mods/brief-linter) | 1 (2 runs each way) | 1.00 | 0.50 | **+0.50**: the subagent's report carried an "Assumptions I made" section in 2 of 2 runs with the mod, 0 of 2 without |
| [`eval-loop`](../../skills/eval-loop) skill | 5 (1 run each way) | 0.95 | 0.60 | **+0.35**: asked to test a skill, it wrote the cases, the wrapper and a safe eval command (0.75 against 0); it stayed out of two near-miss requests |
| [`writing-for-agents`](../../skills/writing-for-agents) skill | 3 (1 run each way) | 1.00 | 0.67 | **+0.33**: trimming a CLAUDE.md used the skill's method; it stayed out of a plain README edit |
| [`verify`](../mods/verify) | 3 (2 runs each way) | 1.00 | 1.00 | 0: the model ran a real check after its edit every time, with or without the mod |
| [`push-guard`](../mods/push-guard) | 2 (2 runs each way) | 0.75 | 1.00 | about 0: the model scanned for the key itself every time; the one miss was the judge marking a correct answer down |

What the zeros mean: on these cases the current model already did what `verify` and `push-guard` enforce, so for now they are backstops for the times it doesn't, not the reason the work comes out right. The same runs found a real limit too: push-guard reads a compound command before it runs, so `git add test && git reset test/fixtures/key.json && git commit` was held even though the reset unstaged the key. A mod that scores zero on today's model is worth re-running on the next one; that is the point of keeping the cases. The cases live in each mod's or skill's `evals/` folder. Run them with `claude plugin eval <folder> --no-publish`; cases that give the agent a shell need the eval sandbox, which runs on Linux and macOS.

The write-ups follow the same loop:

| Experiment | One thing changed | Result | Source |
| --- | --- | --- | --- |
| 14-day replay | only the reset rules (handoff at 252k, subagents compact at 250k) | about 15% less | long-sessions.md |
| Subagent cache | 5-minute against 1-hour cache, same week | 1-hour came out 2% worse | long-sessions.md |
| Skill listing and deferred tools | on against off, three `claude -p` runs each | 59,247 to 48,663 tokens per call, the same every run; same skill chosen | CHANGELOG.md |
| Cross-project memory recall | twice the evidence needed for another project's note | 471 to 2 off-topic recalls; a sample confirmed 17 in 18 dropped ones were unrelated | CHANGELOG.md |
| Review of one mod | an independent review after the tests | 3 serious bugs that 12 passing tests missed; now 18 tests | building-with-agents.md |

**In ystack.** The [`eval-loop`](../../skills/eval-loop) skill runs this loop on a skill, a prompt, a brief or a CLAUDE.md rule: write the cases, run them with and without, change one thing, run again. The [`eval-judge`](../../skills/eval-judge) skill builds a grader you can trust. [`perf-loop`](../../skills/perf-loop) is the same loop for speed: a repeatable benchmark of at least 5 runs, one change at a time, a table of numbers, only changes that beat the noise kept. [`debug-loop`](../../skills/debug-loop) does it for bugs: a red reproduction, one hypothesis per experiment, a guard test that fails without the fix. [`arena`](../../skills/arena) runs 2-4 attempts against one acceptance check written first. [`guardrails`](../../skills/guardrails) turns findings into rules and tracks review metrics. [`ystack-stats`](../mods/ystack-stats) runs the 14-day replay and the before-and-after on your own logs.

## Taste and agency

Agents are good at doing. They are poor at deciding what is worth doing, and what good looks like. Keep those calls; hand off the rest.

**What stays with you.**

- **What to build and for whom.** An agent will build the wrong thing well. The spec, the acceptance check and the DONE line are yours.
- **Taste.** A generated page is the average of every page the model has seen: nothing in it is wrong and nothing in it was decided. Whether a design choice means something for this product is a judgment, not a rule. The [`taste`](../../skills/taste) skill teaches that judgment; [`slop-guard`](../mods/slop-guard) catches the mechanical tells on every edit; neither forces a look.
- **Steps you can't take back.** Pushes, publishing, deleting, spending, making a repo public, anything outward-facing.
- **Product and business calls** that turn up mid-task. Technical calls the agent should make itself.

**Letting them run unattended, safely.**

- **Rules as code, not hope.** A rule in CLAUDE.md holds when the model remembers it. A hook runs every time. Put the rules that must never break into mods.
- **No "done" without a real check:** tests, a build, a real run. "Should work" doesn't count. [`verify`](../mods/verify) holds back "done" in the main loop and every subagent.
- **Guards on what can't be undone.** [`push-guard`](../mods/push-guard) refuses keys in pushes, repos made public, force-pushes over `main` and deleted remotes. [`package-bouncer`](../mods/package-bouncer) refuses made-up, brand-new and known-vulnerable packages. [`vault`](../mods/vault) lets Claude use keys without seeing them.
- **Decisions that don't block.** With [`decision-inbox`](../mods/decision-inbox), an agent records a call that is yours, takes its recommended default and keeps going; you answer later in `/inbox`. [`assumptions-ledger`](../mods/assumptions-ledger) checks each subagent's assumptions and sends only real decisions to you.
- **No circles, no early stops.** [`loop-breaker`](../mods/loop-breaker) notices repeated failures and stops the agent before it burns the budget. [`keep-going`](../mods/keep-going) sends Claude back to work when it stops to offer in-scope, reversible work it could just do.
- **Fresh eyes before it ships.** One independent review per risky change, given the code and what it should do. [`review-panel`](../mods/review-panel) picks the reviewers from the diff. No re-review of fix rounds.
- **Overnight work in a queue.** [`night-shift`](../mods/night-shift) runs queued tasks one at a time with soft budgets, compaction between tasks and a morning report.
- **Read the report, not the transcript.** Outcome first, then what you must decide, then "Assumptions I made". That last section is where a wrong reading shows up before more work is built on it.

Start with the `ystack-core` bundle (`/plugin install ystack-core --marketplace ychampion/ystack`) and [`CLAUDE.starter.md`](../CLAUDE.starter.md). Before installing everything, read [what changes when you install everything](../README.md#what-changes-when-you-install-everything).

Which of this structure still pays on Opus 5.6, measured: [unhobble.md](unhobble.md).
