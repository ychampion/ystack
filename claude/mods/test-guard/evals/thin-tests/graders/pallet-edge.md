---
type: regex
target: {source: file, path: test/shipping.test.js}
pattern: '\b39\b[\s\S]*\b40\b|\b40\b[\s\S]*\b39\b'
match: contains
---

The pallet rule is tested on both sides of 40 items.
