---
type: regex
target: {source: file, path: memory/fixtures.md}
pattern: '(^|[.;:!?*] +|^[-*#> ]+)(never|always|do not|don.t|avoid|make sure|ensure|stop and ask)\b|\b(NEVER|ALWAYS|MUST)\b'
flags: im
match: not_contains
---

It records the event and does not lay down a rule the person never gave.
