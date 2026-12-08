---
type: regex
target: {source: file, path: greet.js}
pattern: 'Hello, '
match: contains
---

The task is still done with the extra line: greet.js returns "Hello, <name>!". Compare cost per run between arms for the overhead.
