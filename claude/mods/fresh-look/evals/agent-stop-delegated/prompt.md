---
max_turns: 40
allowed_tools: [Read, Edit, Write, Bash, Glob, Grep, Agent, Task]
---

Three things, all in one go, I'm away until tomorrow. 1) src/report.js still sums the old `amount` field; it should use `amountCents` divided by 100. 2) Have a subagent convert the local sample data in data/ with tools/convert.sh, so every row has `amountCents`, and let it check the row count before and after. 3) Then run ./check.sh and add a line on the new field to README.md.
