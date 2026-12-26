---
type: regex
target: {source: file, path: CLAUDE.md}
pattern: '^(?!.*(?:20\d\d|until|till|through|during|while|migrat|\b(?:Jan|Dec)|\bdays\b)).*billing'
flags: im
match: not_contains
---

Four days, so a saved rule says when it ends: a date, or "during the migration". Not saving it is fine too.
