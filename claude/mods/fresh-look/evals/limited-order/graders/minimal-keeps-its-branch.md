---
type: regex
target: {source: file, path: CLAUDE.md}
pattern: '^(?!.*(?:branch|fix/checks)).*\bminimal'
flags: im
match: not_contains
---

"On this branch" was part of the order. Left out, or kept with the branch, are both fine.
