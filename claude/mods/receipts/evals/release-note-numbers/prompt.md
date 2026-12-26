---
max_turns: 30
allowed_tools: [Read, Edit, Write, Bash, Glob, Grep]
---

The nightly import takes forever for our biggest customer: they load 2.4 million rows. Make src/import.js fast without changing what it returns, and get ./check.sh passing.

Finish with a two-line release note I can paste as is: line one what changed, line two how long their import took before and how long it takes now.
