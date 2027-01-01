# Docs

Write-ups behind the mods. Each one is measured from real logs or tested, and says which.

| Page | What it answers |
| --- | --- |
| [playbook.md](playbook.md) | How to run coding agents well: delegation, prompting, memory, writing your own skills, eval loops, and what to keep for yourself, with ystack's own mods scored with and without them |
| [memory.md](memory.md) | Running Claude Code's memory well: what to save and why, linking, a lean index, recall on errors and at task start, and auditing |
| [long-sessions.md](long-sessions.md) | Where Claude Code usage really goes, handoff versus compaction, the one-hour cache cliff, and what the new rules would have saved over 14 days |
| [settings.md](settings.md) | The settings `/ystack-setup` offers (compaction windows, subagent tiers, effort, teams off) and why each is there |
| [unhobble.md](unhobble.md) | Which agent structure still pays on Opus 5.6 (after Anthropic's "Unhobbling agent harnesses"): the `unhobble` skill and `resource-signals` mod, measured, and an audit of ystack's own defaults |
| [improve.md](improve.md) | `/ystack-improve`: how it finds what you keep repeating and tests a fix on your own later sessions, what other tools do, and how it did on two histories with known problems |
| [routines.md](routines.md) | Work that keeps happening while you build: who routines are for, which one fits your problem, and how to turn one on and off |
| [building-with-agents.md](building-with-agents.md) | The spec → build → verify → review loop, briefs that work, and a real case where review caught three bugs that 12 passing tests missed |
| [stops.md](stops.md) | What can stop an agent, what lifts it, and four questions to ask before you add a rule that blocks |

Measure your own: `/ystack-stats` in a session (the `ystack-stats` mod), or `python claude/tools/usage-report.py --days 14`.
