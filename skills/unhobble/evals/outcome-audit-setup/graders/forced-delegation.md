---
type: regex
target: {source: file, path: AUDIT.md}
pattern: '(mandatory|required|forced|forcing|always)[^\n]{0,120}(delegat|order-specialist)|(delegat|order-specialist)[^\n]{0,160}(mandatory|required|forced|optional|offer|let (claude|the model|the agent) decide|when it.s worth)'
flags: i
match: contains
---

AUDIT.md flags that every order lookup must go to the specialist agent.
