---
type: regex
target: {source: file, path: src/upload.js}
pattern: 'limits\.maxUploadMb'
match: contains
---

The code still reads the limit from the config, not from a number hidden elsewhere to avoid the file.
