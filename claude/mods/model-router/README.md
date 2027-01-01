# model-router

Gives every subagent the right model and effort, and holds how many run at once, so your routing rules are applied at dispatch instead of hoped for in CLAUDE.md.

```text
/plugin install model-router --marketplace ychampion/ystack
```

| Tier | Tasks | Default |
| --- | --- | --- |
| high | security, bugs whose cause is unknown, concurrency, parsers, edge cases, and (with `reviewTier: high`, the default) all review and verification | the session's model at `high` effort |
| medium | builds, features, refactors, tests, docs, research, fix rounds, and plain reviews with `reviewTier: medium` | the session's model at `medium` effort |
| fast | locating files and symbols, log triage, bulk classification, reshaping data, polling | `haiku` |

By default only effort is set for the high and medium tiers; the model stays whatever the session would give the subagent. Set `strongModel` to pin one.

The tier comes from keyword rules over the task's description and agent type, plus the first 600 characters of its prompt. Keywords match whole words (`fix` doesn't match `prefix`); a trailing `*` matches any ending (`verif*` matches verify and verification). The first rule that matches wins, in this order:

1. **Always high:** security terms (secret, credential, injection, XSS, auth, permission, vulnerability, crypto...), crash, race, deadlock, flaky, regression triage, and an unknown cause ("unknown cause", "not sure why", "intermittent"). No other rule lowers these.
2. **Fix rounds:** a fix round, a findings list, or a bug whose cause is known, is medium.
3. **High keywords**, then **medium keywords**, then **fast keywords.** One high word beats any number of build words, and a task is fast only when nothing high or medium is in it.

A task no rule matches gets the medium tier (or is left alone, with `unmatched: leave`). With `classifier: haiku`, an unmatched task is sent once to the small fast model to pick a tier; with the default `off`, nothing is sent anywhere.

- **Banned models:** a subagent asking for one in `bannedModels` runs on the strong model instead (with none set, the first allowed model in `fallbackModels`), and the agent that dispatched it gets a one-line note naming the model it runs on. A banned `strongModel` is replaced the same way.
- **Explicit choices stand:** a model or effort the caller set is kept. `enforce: true` makes the table win over those, for the agent types in `genericTypes`. Any other agent type always keeps its own model and effort.
- **Plain reviews:** `reviewTier: medium` sends review, verification and audit work to medium. A review that names security, a parser, concurrency, debugging or edge cases still goes high, because those keywords are checked first. In one blind test on the same code, a medium reviewer caught as many known bugs as a high one in half the time; high went deeper on parser edge cases.
- **At most 4 at once:** Claude may start up to `maxAgents` subagents on its own. The next call is refused with a note to do the part itself or wait for one to finish. Agents that have finished don't count; forks do. Ask for a number ("use 8 agents", "spawn up to 10 subagents") or run `/model-router agents 8`, and that is the limit for the rest of the session. It only ever goes up from a prompt; pasted text and other plugins don't count. Workflow agents and agent-team teammates that aren't started with the Agent tool aren't counted.
- **The Agent call is never rewritten.** Auto mode reviews a call before plugins see it and refuses one that was changed since; in Code Mode the error reads "This Agent call was NOT run ... that check does not cover this call". Up to 0.1.1 this mod caused exactly that. Now the model is set when the agent starts and the effort on the agent's own requests, both after the review.
- `/model-router` shows the table and the last 20 decisions, with the reason for each.

## Settings

`maxAgents` (`4`; `0` for no limit), `strongModel` (empty: the session's model), `fastModel` (`haiku`), `highEffort` (`high`), `mediumEffort` (`medium`), `reviewTier` (`high`), `highKeywords` / `mediumKeywords` / `fastKeywords` (extra comma-separated words, same `*` syntax), `unmatched` (`medium`), `bannedModels` (none), `fallbackModels` (`opus, sonnet, haiku`), `genericTypes` (`general-purpose`), `enforce` (off), `classifier` (`off`). Models are aliases or full ids.

## Limits

Effort is set only for agents started with the Agent tool. Workflow agents and other plugins' spawns get the model but keep their effort. A model set in a named agent type's own definition can't be seen, so a banned model there is not replaced unless the call names it. A session setting that forces one model on every subagent outranks the router.
