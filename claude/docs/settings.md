# The settings, and why each one is there

`/ystack-setup` (in the `ystack-setup` mod) shows each of these with its current state. You tick what you want and press Apply. It backs up every file first and can undo. This page explains them.

The figures come from one heavy user's own logs: 14 days of Claude Code on Opus, about 60,000 API calls. To get yours, run `/ystack-stats` or [`tools/usage-report.py`](../tools/usage-report.py).

## 1. Compact the main model at 400k, not at the window

```json
{ "modelSettings": { "<your Opus model id>": { "autoCompactWindow": 400000 } } }
```

Older Claude Code versions let a conversation on a 1M window grow toward the limit before compacting it. Since 2.1.334, Claude Code's own default compacts most current 1M models near 400K, but that default is still rolling out and doesn't cover every model or provider, so set the key anyway: it pins the number whatever the default does next. `/autocompact`, and the Auto-compact window row in `/config`, save the same per-model setting. Every call re-reads the whole context, so the stretch near the limit is where a session spends the most per call. In the logs, compaction fired at a median of 365k, and the six sessions that made 91% of all usage sat there for days. 400k keeps the full window as headroom for a big file or log, without making a habit of it.

When a new model ships, add the same key under its id, and move any `ANTHROPIC_DEFAULT_*_MODEL` pins you set: a stale one keeps every `opus` subagent on the old model after your main session has moved. `/ystack-setup` lists both. The setting is per model, so set it for **every model you run as the main loop**, including one you only switch to with `/model` for orchestration. In the logs, an orchestrator on a second model without the key grew to 968k; two-thirds of that session's usage came from calls above 400k, most of them wakeups from finished subagents re-reading the whole context.

## 2. Subagents that compact at 250k

Two agent files, `~/.claude/agents/opus-medium.md` and `opus-high.md`:

```yaml
---
name: opus-medium
description: Default builder. Features, refactors, tests, research, docs, fix rounds, bugs whose cause is known.
model: opus
effort: medium
autoCompactWindow: 250000
---
```

`opus-high` is the same with `effort: high`, for security, bugs whose cause is unknown, concurrency, parsers and numeric code, and for reviews of that kind of code. Ordinary reviews run at medium (section 3).

Subagents made **73%** of all usage in the logs. A long subagent run has nobody to type `/clear`, so compaction is its only reset. Replaying those runs with compaction at 250k instead of 400k:

- **cut their context re-reads by 26%** over one day;
- **cut subagent usage about 14%** over 14 days.

The main session stays at 400k, where you can hand off by hand (see [long-sessions.md](long-sessions.md)).

The window setting only ever lowers the point where compaction starts. It never raises the model's limit.

**Leave out what subagents never use.** `disallowedTools: Skill, Agent` in the agent file drops the skill listing and the agent listing from the subagent's context, not just the two tools. Add the MCP servers your subagents never call the same way (`mcp__<server>` blocks every tool of that server, and their names leave the deferred-tool list too). Measured on one setup, a subagent's starting context went from 40.1k to 21.3k tokens, and it's re-read on every call the subagent makes. In two weeks of logs, about 500 subagents loaded a skill 14 times and started agents a few dozen times; that work goes to `general-purpose`, which keeps everything.

## 3. Effort comes from the agent file, not from hope

A subagent takes `effort:` from its agent file's frontmatter. If the file has none, it inherits the main session's level. That's why the two files above exist: dispatching `opus-medium` or `opus-high` is how you choose effort per task. The Agent tool's own `effort` input, when a call sets it, wins over the file (checked by logging a call: an `opus-high` dispatch with `effort: medium` ran at medium).

**Medium is the default** for building. In one day of logs, 40 of 52 subagents ran at high, mostly builds and fix rounds, and high made 59% of all usage. Moving those to medium is where effort saves. Keep high for the work where mistakes hide in edge cases: security, unknown bugs, concurrency, parsers.

**Most reviews can run at medium too.** A 30-day study of 770 subagents found 56% of high-effort spend went to builds, fix rounds and known-cause fixes, with the same redo rate at either tier. In a blind test, two fresh reviewers got the same code and brief. The medium one caught 3 of 5 known bugs and wrote a full report in 12 minutes. The high one caught 2 of 5 in 24 minutes, though it went deeper on parser edge cases. That's one test, not proof, but it is why reviews of security, parser and concurrency code stay at high and the rest move to medium.

Levels don't carry over between models. On Opus 5.6 one coding task came out perfect at every level, and `xhigh` cost about twice as much as `high` ([numbers](unhobble.md#on-opus-56)).

The [`model-router`](../mods/model-router) mod enforces this at dispatch: `reviewTier: medium` for plain reviews, and `enforce` with your agent types in `genericTypes` so a build sent to `opus-high` still runs at medium.

## 4. The small model compacts at 100k

```json
{ "modelSettings": { "<your Haiku model id>": { "autoCompactWindow": 100000 } } }
```

Haiku is for pointer work: finding files, triaging logs, reshaping data. Its long prompts cost more per token past a size threshold. Compacting at 100k keeps it under that and keeps its cache reads cheap.

## 5. Agent teams off

```json
{ "env": { "CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS": "0" } }
```

A background subagent sends one notification, when it finishes. A teammate wakes the lead every time its turn ends, and each wake re-reads the lead's whole context. In one 9-day session, **360 idle pings cost 32% of the session's usage, with no new work in them.** Subagents can still message each other by name when they need to coordinate. Turn teams on only when agents must argue with each other, such as in an adversarial review.

## 6. Turn off plugins you don't use

Every enabled plugin's agents are listed in every call, in the main session and in each subagent, used or not. Check your transcripts for which plugins' skills and agents you actually called, and disable the rest (`enabledPlugins`: `false`, reversible). In the logs, ten plugins with no use in 45 days took the agent listing from 5.2k to 3.8k tokens per call. The skill listing didn't shrink: Claude Code caps it at a fixed budget, so removing skills only frees room for others.

## 7. The companion mods

`context-meter` does the handoffs. `ystack-stats` shows what they and the settings saved. `/ystack-setup` lists their install commands and doesn't run them.
