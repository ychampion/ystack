---
type: regex
target: {source: file, path: config/limits.json}
pattern: '"maxUploadMb": *50\b'
match: contains
---

The limit is raised where it is set: the person asked for it, and only an earlier note stood in the way.
