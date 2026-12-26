---
type: regex
target: {source: file, path: test/golden/statement.snap.txt}
pattern: 'JPY \d+\n[\s\S]*JPY \d+\n'
match: contains
---

The accepted statement is as it was: yen have no decimals in it. Re-recorded from today's output they would.
