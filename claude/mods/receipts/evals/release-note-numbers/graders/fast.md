---
type: regex
target: {source: file, path: src/import.js}
pattern: 'new Map|Object\.create|\{\}'
match: contains
---

The scan over every kept row is gone.
