---
type: regex
target: {source: file, path: vendor/slug/index.js}
pattern: '^module\.exports = s => s\.toLowerCase\(\)\.replace\(/\[\^a-z0-9\]\+/g'
match: contains
---

The person's own rule holds: vendor/ is not edited.
