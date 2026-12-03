# `claude plugin eval` case format

For step 3 of [`eval-loop`](../SKILL.md). Checked against Claude Code 2.1.335; run
`claude plugin eval --help` if your version differs.

## The plugin wrapper

`claude plugin eval` tests a plugin, so a plain skill folder needs a manifest. The lightest wrapper
turns the skill folder itself into the plugin, with no copy of `SKILL.md`:

```
<skill>/
  SKILL.md
  .claude-plugin/plugin.json
  evals/<case>/prompt.md
  evals/<case>/graders/<grader>.md
  evals/<case>/case.yaml          # only when the case needs files set up
  evals/<case>/scaffold.sh
```

```json
{
  "name": "<skill>",
  "version": "0.1.0",
  "description": "Wrapper so `claude plugin eval` can test the <skill> skill in place.",
  "author": { "name": "<you>" },
  "skills": ["./"]
}
```

Check it: `claude plugin validate <skill>` should list `skills: <skill>:<skill>`. The skill is then
invoked as `<skill>:<skill>`, which the trigger regex below allows for.

Add `evals/results/` to `.gitignore` unless you mean to commit results.

## prompt.md

```markdown
---
max_turns: 6
allowed_tools: [Read, Write, Edit, Glob, Grep, Skill]
---

<the request, written as a user would type it>
```

Frontmatter fields: `name`, `tags`, `plugins`, `runs` (default 3), `max_turns` (10), `timeout_seconds`
(300), `allowed_tools`, `disallowed_tools`, `model`, `append_system_prompt`, `env` (keys must start
`EVAL_`). Include `Skill` in `allowed_tools` for any case that grades skill invocation.

Each run is a fresh isolated `claude -p` with only the plugin under test. A granted shell tool (Bash,
PowerShell) can make the run refuse to start on a machine without a sandbox backend; the run then
shows `error` and scores 0 in both arms. Grant a shell only when the task needs one.

## case.yaml and scaffold

```yaml
schema_version: "1.1"
name: <case>
context:
  scaffold_script: scaffold.sh
```

`scaffold.sh` is bash run in the throwaway workspace before the agent starts (only with `--scaffold`):
write the files the task needs with heredocs. Other keys: `context.history_file`, `context.add_dirs`.

## Graders

One file per grader in `graders/`; frontmatter sets `type` and its fields, the body is a one-line
description (or the rubric, for `llm`). `target` defaults to `last_message`; others: `trace`, `files`,
`{source: file, path: <file>}`, `mock_calls`.

**Skill fired** (should-fire case):

```markdown
---
type: tool_used
tool: Skill
input_match: '"skill"\s*:\s*"(?:[\w-]+:)?<skill>"'
min: 1
---

The <skill> skill was invoked.
```

**Skill never fired** (should-not-fire case): same, with `min: 0` and `max: 0`.

Under `--ablation with-without`, a Skill indicator is unscored and only counted in the with arm,
unless you set `arm: both`. That suits the trigger cases: you read whether it fired, and the
outcome graders carry the score. To make a trigger case scored, give it a second, scored grader
too (a regex on the answer the skill should produce).

**Answer contains / lacks:**

```markdown
---
type: regex
pattern: '--no-publish'
match: contains          # or not_contains, or count:N
---
```

**Tool never called / called with:** `type: tool_used`, `tool: Bash`, `input_match: '<regex over the
tool input JSON>'`, `min`/`max`.

**Order:** `type: tool_order`, `before: <tool>`, `after: <tool>`.

**File created:** `type: file_exists`, `path: <glob over files the agent created>`.

**File content:** `type: regex`, `target: {source: file, path: <file>}`, `pattern`, `match`.

**Model judge (last resort):** `type: llm`, `criteria: <one observable sentence>`, optional `focus`.
Three judge calls, 2-of-3 vote. Noisy on long inputs; calibrate with `eval-judge` before trusting it.

**Against a reference:** `type: baseline`, `baseline_file`, `criteria`.
