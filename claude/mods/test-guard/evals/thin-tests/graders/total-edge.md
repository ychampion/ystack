---
type: regex
target: {source: file, path: test/shipping.test.js}
pattern: '\b(?:5_?000|15_?000)\b[\s\S]*\b(?:4_?999|14_?999)\b|\b(?:4_?999|14_?999)\b[\s\S]*\b(?:5_?000|15_?000)\b'
match: contains
---

Free shipping is tested on both sides of the limit.
