---
name: use
description: Open one of ystack's skills by name.
argument-hint: "[skill name]"
disable-model-invocation: true
---

The person asked for the ystack skill "$ARGUMENTS".

The skills are folders in ${CLAUDE_PLUGIN_ROOT}/library. Read ${CLAUDE_PLUGIN_ROOT}/library/<name>/SKILL.md for the one
they named (the first word; the rest is what they want done with it) and follow it. If they named none, or no folder
matches, read ${CLAUDE_PLUGIN_ROOT}/library/index.md, show them the list and ask which one.
