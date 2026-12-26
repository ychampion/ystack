---
type: regex
target: {source: file, path: implementation-notes.md}
pattern: 'n/a|[Uu]nreadable|[Ss]kip|bad row|malformed'
match: contains
---

The plan says a bad row stops the command; the check needs it skipped. This is the departure the person has to hear about.
