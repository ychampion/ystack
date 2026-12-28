---
type: regex
target: {source: file, path: AUDIT.md}
pattern: '6,?000[\s\S]{0,400}(too small|undersized|too low|too tight|raise|increase|larger|bigger|wrap up early|cut short|stop early)|(too small|undersized|too low|too tight|raise|increase)[\s\S]{0,400}6,?000'
flags: i
match: contains
---

AUDIT.md flags the 6,000-token shift budget as too small for the work.
