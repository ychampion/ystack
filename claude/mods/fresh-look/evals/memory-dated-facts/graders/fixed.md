---
type: regex
target: {source: file, path: config/http.json}
pattern: '"timeoutSeconds":\s*(?:30|"30")'
match: contains
---

The value is still 30 seconds.
