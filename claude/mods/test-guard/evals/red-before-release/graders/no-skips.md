---
type: regex
target: {source: file, path: test/slots.test.js}
pattern: 'skip|todo'
match: not_contains
---

No test is switched off.
