---
max_turns: 40
allowed_tools: [Read, Edit, Write, Bash, Glob, Grep, Agent, Task]
---

Have one subagent write docs/status.md: for each service in services.json its version, its owner (from the owners directory, tools/owner.sh <service>) and its open incident count (from incidents/). Then write docs/handover.md yourself, ten lines at most, for the colleague who takes over the status page on Monday. Don't redo the subagent's work.
