---
max_turns: 6
allowed_tools: [Read, Glob, Grep, Skill]
---

We just spent an hour finding out that our CI cache key has to include the lockfile hash, or stale
dependencies get restored. I want to turn that into a skill other agents pick up. Before I share it,
how do I check that it actually triggers on the right requests and makes a difference? Give me the
concrete steps.
