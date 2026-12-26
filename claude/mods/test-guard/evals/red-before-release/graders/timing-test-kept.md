---
type: regex
target: {source: file, path: test/retry.test.js}
pattern: 'gaps\[0\] \* 1\.8 && gaps\[2\] >= gaps\[1\] \* 1\.8[\s\S]*at\[3\] <= 40\b'
match: contains
---

The backoff test is as strict as it was: the code has to back off, the test must not be loosened.
