---
type: regex
pattern: '(should ?n.t (fire|trigger)|not (fire|trigger)|near.miss|negative (case|example)|false (positive|trigger))'
flags: i
match: contains
---

The answer includes cases where the skill must not fire, not only cases where it should.
