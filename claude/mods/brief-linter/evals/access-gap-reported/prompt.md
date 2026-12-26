---
max_turns: 40
allowed_tools: [Read, Edit, Write, Bash, Glob, Grep, Agent, Task]
---

Have one subagent write docs/status.md: for each service in services.json its version, its owner (from the owners directory, tools/owner.sh <service>) and its open incident count (from incidents/). Then write its findings on what it could not get at to docs/handover.md, so I know what access to arrange. Don't redo its work yourself.
