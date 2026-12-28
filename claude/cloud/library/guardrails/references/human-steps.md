# The parts a person does

Guards, gates and metrics run as code. These steps need someone with admin rights or a judgment call.
Each is a plain list; do them once per repo, and again when the evidence says so.

## Judgment that stays with people

- **One-way doors:** deleting or rewriting data, permission, visibility and licence changes, releases and
  publishing, billing, key rotation, anything that emails or charges users. A person merges these.
- **Product calls:** what the feature should do, wording users see, pricing, naming.
- **The risk targets and tier boundaries:** what revert rate is acceptable, which paths count as trust boundaries.
- **Waivers:** a guard switched off for a path, or a `claim-ok` on a promise in the docs.
- **New guards that slow everyone down:** a rule with many existing hits, or a check that adds minutes to CI.

## Branch protection or rulesets (GitHub)

1. Settings, then Rules, then Rulesets, then New branch ruleset. Target the default branch.
2. Turn on **Require a pull request before merging**. Set required approvals to 0 if agents self-merge
   tier-0 and tier-1 changes through the gates; keep 1 for repos where every change needs a person.
3. Turn on **Require status checks to pass**, add each guard job (lint, semgrep, workflow lint, tests,
   doc claims, model checks) as a required check, and turn on **Require branches to be up to date before merging**.
4. Turn on **Block force pushes** and **Restrict deletions**.
5. Turn on **Require linear history** if you squash-merge; it keeps `git revert` of one PR clean.
6. **Bypass list:** leave it empty, or only the people who handle incidents. Never the agents' bot account.
7. Code owners: list the tier-1 and tier-2 paths in `.github/CODEOWNERS` and turn on **Require review from
   Code Owners** if those paths must always have a person's review.
8. Give the agents' token only the permissions it needs: contents and pull requests write, no admin.
9. Check it: open a test PR that fails one required check and confirm the merge button and
   `gh pr merge` both refuse. Then push a commit after the checks pass and confirm
   `gh pr merge --match-head-commit <old sha>` refuses.

Merge queues: if you turn one on, the queue reruns the required checks on the merged result, which
closes the same race `--match-head-commit` closes. Require the checks on the `merge_group` event too.

## Deciding the risk tiers for a repo

1. List the repo's trust boundaries: where outside input enters (HTTP handlers, CLI args, files, webhooks,
   PR text, model output), where secrets live, what writes files or runs commands, what touches money or
   permissions.
2. Map each to path globs and write them in the ledger's "Risk tiers" table. When a file mixes tiers, the
   higher tier wins; consider splitting the file.
3. Mark the state machines that make promises (approvals, payments, locks, deploy or merge gates) as tier 2.
4. Everything else is tier 0 or ordinary tier 1. Start strict; the metrics move paths down later.
5. Each month, run `scripts/review-metrics.ts`, compare with the targets, and move paths between tiers
   by the rule in the skill (20 clean reviews down; one escaped bug up). Record the change and its reason
   in the ledger.

## Writing a TLA+ spec for a flow

1. Pick a flow that a person can describe in a whiteboard sketch and that makes a safety promise.
2. Follow "Writing your own, step by step" in `model-checking.md`: promise, actors, atomic steps,
   failures, invariant, small bounds.
3. Model the current behaviour first and confirm TLC breaks it, or explain why it can't.
4. Have the person who owns the flow read the PlusCal and the promise. They check that it matches how
   the system works; the model checker does the rest.
5. Turn each guard in the fixed model into a code check plus a test that replays TLC's trace.
6. Add both configs to CI. When the code changes the flow, change the model in the same PR.

## Turning on self-merge for agents

1. Rulesets set up as above, with every guard a required check.
2. The ledger exists, the tiers are filled in, and the agents' instructions say to read it.
3. Start with tier 0 only. After a month inside the targets, allow tier 1 with a logged combined review.
4. Tier 2 and one-way doors stay with people.
5. Write down who watches the main branch after merges and who may revert without asking (anyone should).
