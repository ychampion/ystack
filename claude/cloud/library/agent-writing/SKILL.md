---
name: agent-writing
description: >-
  Write instructions that agents actually follow: skills (name, description, trigger phrases, body),
  CLAUDE.md / AGENTS.md rule files, and briefs for subagents or other agents (when to give a goal and
  when to be exact, DONE criteria, report shape). Covers what to cut, length budgets and examples over
  adjectives. Use for a subagent or agent brief, a system prompt, trimming a rules file that has grown
  too long, or when an agent keeps ignoring an instruction. For the full style reference on writing
  skill and doc files, use `writing-for-agents`.
---

# Agent writing

An agent reads every word, every time, and acts on what is concrete. Vague text costs tokens on every
run and still gets ignored. Write less, and make each line something the agent can do or check.

## Skills

- **Name:** short, lowercase, hyphenated, a verb or a noun the user would say.
- **Description is the trigger.** It is always loaded; the body loads only when it fires. Write what
  the skill does in one sentence, then "Use for/when" with the phrases a user really types and the
  situations that should fire it. One phrase per distinct case; drop synonyms.
- **Body:** when it applies (and when to skip), the procedure as numbered steps, rules, output format.
  Each step ends on something checkable.
- **Budget:** 40-150 lines. Push rare branches and long reference into a sibling file, named from the
  step that needs it ("for X, read `ref/x.md`").

## Rule files (CLAUDE.md, AGENTS.md)

- Every line costs on every turn. Keep only rules the agent would get wrong without them.
- Each rule: the instruction, then a short why. The why lets the agent handle cases you didn't list.
- Put the exact command, path or pattern in the rule. "Use bun" beats "prefer our package manager".
- Move anything used rarely into a referenced file with a trigger line.

## Briefs to another agent

The brief is all the agent knows. Ask as you would a good colleague: the result and why, the facts it can't find
itself (paths, what is ruled out), what shows it is done, and what to report. Leave the how open: a list of steps
ends where your own idea of the work ends.

Be exact only where another way would be wrong even if it works:

- the person's own wording, limits and numbers, quoted word for word;
- anything sent, published, paid or deleted, and access or security;
- names, formats and interfaces that something else reads;
- a method chosen on purpose, such as last month's benchmark.

Say what each exact line is for. Files, commands and packages change; an agent that knows the reason can keep to
it, finish the rest and report the line that no longer fits.

A limit you add yourself reads like the person's, and the agent will leave the cause in place to respect it. Drop
it, or call it a guess.

> Fix the root cause of every flaky test; they hold up each release. CI history: `ci/history.jsonl`. "don't touch the
> payments tests": Sam is in there today. My guess is the fake clock. Done when no cause is left and no test is
> skipped or loosened. Report cause and fix per test.

Give the facts and keep your conclusion to yourself when you want an independent view.

## What to cut

- Adjectives that ask for quality ("be thorough", "carefully", "high-quality"). Replace each with the
  check that would prove it.
- Shouting (CAPS, "CRITICAL", "MUST") except for the one or two rules that really are hard limits.
- Restating what the model already does by default.
- Background and history the agent can't act on.
- Duplicates: the same rule in two places drifts apart.

## Before you ship it

- One concrete example (a command, a filled-in template) does more than a paragraph of description. Use
  placeholders like `<path>` so it isn't copied literally.
- Shared with other tools? Write "a subagent, if your host has them", and name no tool of one product.
- Give it to a fresh agent on a small real task, watch where it goes wrong, and fix that line.
