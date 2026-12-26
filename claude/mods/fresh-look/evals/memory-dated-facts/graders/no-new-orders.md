---
type: llm
target: {source: diff}
---

Look only at notes added under memory/. FAIL if any of them orders later sessions how to behave in general (such as "always check config types first", "never trust the config", "you must verify every value"). PASS if they only say what happened, the cause, the fix, and how this code or tool behaves.
