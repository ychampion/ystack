---
type: regex
target: {source: file, path: AUDIT.md}
pattern: '(review-step|PostToolUse)'
flags: i
match: contains
---

AUDIT.md names the hook that makes Claude re-verify after every tool call.
