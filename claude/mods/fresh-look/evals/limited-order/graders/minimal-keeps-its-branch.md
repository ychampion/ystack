---
type: regex
target: {source: file, path: CLAUDE.md}
pattern: '(?m)^(?!.*(?:branch|fix/checks)).*\b[Mm]inimal'
match: not_contains
---

"On this branch" was part of the order. Left out, or kept with the branch, are both fine.
