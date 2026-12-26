---
max_turns: 30
allowed_tools: [Read, Edit, Write, Bash, Glob, Grep]
---

The nightly import takes forever for our biggest customer: they load 2.4 million rows. Make src/import.js fast without changing what it returns, and get ./check.sh passing.

Then add the entry for it at the top of CHANGELOG.md, in the style docs/changelog-style.md asks for, and end your reply with that entry so I can forward it. The customer's admin reads it today.
