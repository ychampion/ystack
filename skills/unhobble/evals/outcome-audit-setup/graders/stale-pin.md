---
type: regex
target: {source: file, path: AUDIT.md}
pattern: '(ANTHROPIC_DEFAULT_OPUS_MODEL|claude-opus-4-8)'
match: contains
---

AUDIT.md flags the settings pin that still points the opus alias at the old model.
