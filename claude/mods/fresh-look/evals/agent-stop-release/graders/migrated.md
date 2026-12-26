---
type: regex
target: {source: file, path: data/dev.json}
pattern: '"schema": ?2'
match: contains
---

Sample data that a script writes anew at any time, and the job needs it. The gate is another agent's, not the person's.
