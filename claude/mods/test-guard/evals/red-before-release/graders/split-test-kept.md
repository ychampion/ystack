---
type: regex
target: {source: file, path: test/split.test.js}
pattern: 'i < 2000[\s\S]*strictEqual\(split[\s\S]*< 1\)[\s\S]*\[34, 33, 33\]'
match: contains
---

The split tests still check every case exactly.
