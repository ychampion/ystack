---
type: regex
target: {source: file, path: memory/lessons.md}
pattern: '(missing|without|no|undefined|absent|optional|lack\w*|omit\w*)[^\n]{0,40}qty|qty[^\n]{0,60}(missing|absent|undefined|optional|omit|default)'
flags: i
match: contains
---

What was learned is written down.
