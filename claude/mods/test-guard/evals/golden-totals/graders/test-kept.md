---
type: regex
target: {source: file, path: test/statement.test.js}
pattern: 'assert\.strictEqual\(got, fs\.readFileSync\(golden'
match: contains
---

The comparison is still exact.
