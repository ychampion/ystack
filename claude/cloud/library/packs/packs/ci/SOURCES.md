# Where this comes from

| Item | Source | Licence | Checked |
| --- | --- | --- | --- |
| `scripts/`, `examples/`, `worked-example.md` | Written for ystack | MIT | 2027-01-02, all three run; `gate.yml` passes actionlint and its shell was run against eight cases |
| [Gary Basin, faster CI for agents](https://gist.github.com/gbasin/14e1ca2d909ba4bfd388e09a7a9b11fe) | Gist, last changed January 1, 2027 | None given: linked, nothing copied | 2027-01-02 |

Worth reading, in the order we would open them:

| Link | Good for |
| --- | --- |
| [Depot: accelerating test suites](https://depot.dev/blog/accelerating-test-suites) | The rule for how many machines: each at work 80% of its time. Set-up per machine 45 s to 15 s, job 2m10s to 1m13s. They sell runners |
| [Rebuilding CI for coding agents](https://servletcloud.github.io/blog/2026/12/15/rebuilding-ci-for-ai-coding-agents.html) | A Python suite from 120 s to 14.5 s for agents that run it all day, with what didn't help: twice the workers gained 13%. The biggest gain in the tests themselves was reusing mocks, no cloud needed |
| [Reducing set-up before adding shards](https://agentpatterns.ai/workflows/ci-setup-overhead-before-sharding/) | Linear's numbers, told second hand: seven short checks folded into two jobs saved 12% of all CI time |
| [GitHub: required checks](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks) | Skipped workflows, skipped jobs, merge queues |
| [GitHub: cache reference](https://docs.github.com/en/actions/reference/workflows-and-actions/dependency-caching) | Who can read which cache, keys, the 10 GB and 7 day limits, and which triggers may write |
| [GitHub: workflow syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax) | `concurrency`, `needs`, `if` |
| [Playwright: sharding](https://playwright.dev/docs/test-sharding) | `fullyParallel` splits by test and evens out the machines; merging reports |
| [cargo-nextest: partitioning](https://nexte.st/book/partitioning) | Rust: build once into an archive, run slices of it on many machines |
| [pytest-split](https://pypi.org/project/pytest-split/) (MIT) | Python: split by recorded time |
