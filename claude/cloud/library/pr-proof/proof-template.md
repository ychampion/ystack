<!-- Add this section to .github/pull_request_template.md. Fill it with the output of
     skills/pr-proof/scripts/proof-section.ts, or write it by hand in the same shape. -->

## Proof

<!-- Runtime changes: claims shown on the PR head commit. Docs, tests or renames only: write "No runtime change". -->

Ran on `<sha>` (the PR head), <date>. Environment: <browser, OS, build, data>.

| Claim | Result | Evidence |
| --- | --- | --- |
| <what the change does, in the title's words> | pass | <screenshot, trace, log> |
| <the main failure path> | pass | <screenshot, response, log> |

<!-- Performance changes only: at least 5 runs each, before and after, same machine. -->
**Timings** (median / p95)

| Metric | Before | After | Change (median) |
| --- | --- | --- | --- |

**Reproduce**

```bash
<commands a reviewer can run>
```

**Not shown:** <what this proof does not cover>
