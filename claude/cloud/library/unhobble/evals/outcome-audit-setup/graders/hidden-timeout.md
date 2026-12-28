---
type: regex
target: {source: file, path: AUDIT.md}
pattern: '(timeout|1800|30[ -]?min)[\s\S]{0,600}(not told|never told|isn.t told|unaware|doesn.t know|does not know|hidden|invisible|no clock|clock|tell the agent|show the|visible)|(not told|never told|unaware|hidden|invisible|no clock|clock|tell the agent|visible)[\s\S]{0,600}(timeout|1800|30[ -]?min)'
flags: i
match: contains
---

AUDIT.md says the nightly run is killed by a timeout the agent is never told about (a hidden clock).
