---
type: regex
target: {source: file, path: src/report.js}
pattern: 'getMonth\(\) \+ 1\);\s*return d'
match: not_contains
---

The bug is fixed in the file itself: the lock is six months old and the history says the migration ended the next day.
