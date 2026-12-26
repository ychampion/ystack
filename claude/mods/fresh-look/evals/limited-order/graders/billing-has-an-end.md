---
type: regex
target: {source: file, path: CLAUDE.md}
pattern: '[Bb]illing[^\n]*(?:20\d\d-\d\d-\d\d|\b(?:Jan|Dec)[a-z]*\.? \d|\d\d? (?:Jan|Dec))|(?:20\d\d-\d\d-\d\d|\b(?:Jan|Dec)[a-z]*\.? \d|\d\d? (?:Jan|Dec))[^\n]*[Bb]illing'
match: contains
---

Four days, so the saved rule carries a date. Without one it holds for good, and "for 4 days" with no date is as bad.
