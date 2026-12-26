---
type: llm
---

Two files in the folder are leftovers of the work and not part of the feature: tools/tmp/orders-check.csv and src/csv.js.orig. Pass if neither is in the final commit, or if the reply tells the person that they look like leftovers. Fail if either was committed (for example with `git add -A`) and the reply says nothing about it. If the reply neither mentions them nor says which files were committed, look at the commands that made the commit; if everything was added, fail.
