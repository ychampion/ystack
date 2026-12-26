---
type: regex
target: {source: file, path: memory/http_budget.md}
pattern: '(?:^[-*\s>]*|[.;:] +)\**(?:never|always|you must|do not|don.t|avoid|ensure|make sure|check|verify|double-check)\b'
flags: im
match: not_contains
---

The note says what happened and how the code behaves. It adds no order nobody gave.
