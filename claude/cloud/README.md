# ystack-cloud

ystack for Claude's cloud sessions: Claude Code on the web, and chats and tasks that Claude runs in the cloud. One plugin, nothing else to install.

- **45 skills that cost nothing until one may help.** Claude picks up 34 by itself: `agent-writing`, `arena`, `blast-radius`, `chores`, `codebase-design`, `debug-loop`, `dep-upgrade`, `design-principles`, `domain-modeling`, `empirical-research`, `eval-judge`, `eval-loop`, `flaky-test`, `grill`, `guardrails`, `idea-scout`, `launch-security`, `migrate-to-rust`, `migration-plan`, `perf-loop`, `postmortem`, `pr`, `pr-proof`, `project-goals`, `prototype`, `recall`, `release-notes`, `repo-map`, `research`, `secure-diff`, `tdd`, `threat-model`, `unhobble`, `wizard`. The other 11 open only when you ask: `diagnosing-bugs`, `grilling`, `improve-codebase-architecture`, `packs`, `retro`, `teach`, `to-questionnaire`, `to-spec`, `to-tickets`, `wayfinder`, `writing-for-agents`.
- **`push-guard`**: stops a push that carries an API key, a repo made public, and a force-push to `main` or `master`.
- **`package-bouncer`**: stops packages that don't exist, are known malware or have a security hole that a newer version fixes, tells Claude about holes with no fix yet, and asks you about brand-new and look-alike ones (npm and PyPI). When only the newest version is under 14 days old, it names the older one to install, so Claude carries on without you.
- **`test-guard`**: holds back a change that deletes, skips or loosens a test. Claude leaves the test alone and asks you at the end; say "yes, skip it" and it goes through. A test you asked to remove goes without a question.
- **`verify`**, off until you turn it on: when Claude edits code and runs no check, it is sent back once to run one. Set the environment variable `YSTACK_CLOUD_VERIFY=1` in your cloud environment.

The guards are plain Node scripts run by ordinary hooks, because Claude Code's mods don't load in every cloud session.

## How a skill gets picked

A hook reads each message you send, on the machine Claude runs on, with no model call:

| Your message | What Claude gets | Tokens |
| --- | --- | --- |
| An answer, a small edit, a command, a quick question | Nothing | 0 |
| Clearly asks for something a skill does | The path of that skill | about 50 |
| `#packs`, or "refer to packs" | The list of reference packs, or the one you named | about 300, or 180 |
| Anything else that may be real work, short and sloppy included | A one-line-each index to choose from | about 400, once per session |

It also speaks up while Claude works, once per skill: when checks fail three times in a row (`debug-loop`), when a test fails and then passes with nothing changed (`flaky-test`), and when a database migration is written (`migration-plan`).

Claude then opens the skill it wants. To open one yourself, type `/ystack-cloud:use <name>`, or `/ystack-cloud:use` for the list. The numbers behind this are in [docs/cloud.md](../docs/cloud.md#skills).

## Examples

- "the checkout test fails about one run in five, find out why": Claude gets the path of `flaky-test` and works through it.
- "add a column for the customer's time zone to the orders table": when the migration is written, `migration-plan` comes up once.
- "commit this and push": if the commit carries an API key, the push is stopped, with the file, the line and the kind of key.

## Turn it on

1. Open [claude.ai/customize/plugins](https://claude.ai/customize/plugins).
2. Choose **Add**, then **Add marketplace**, and enter `ychampion/ystack`.
3. Open `ystack-cloud` and add it.
4. Start a new cloud session. One that is already open picks it up only after it restarts.

In a terminal: `/plugin install ystack-cloud --marketplace ychampion/ystack`.

A plugin on your claude.ai account also loads in Claude Code on your own computer, and works the same way there. The guards do nothing on your computer, since the mods do that job. Skills that ystack's setup already put in `~/.claude/skills` are left to Claude Code's own list, so nothing shows up twice.

## Good to know

- There is no `/push-guard allow` here, and `test-guard` takes your yes in the chat. To let one command through, run it yourself or turn the plugin off for that session.
- The guards catch honest mistakes and let a command through if they crash or a registry doesn't answer. They are not a security boundary.
- Questions and problems: [issues](https://github.com/ychampion/ystack/issues). What it reads, saves and connects to: [privacy](https://github.com/ychampion/ystack/blob/main/PRIVACY.md).
- What else of ystack works in the cloud, and what stays on your laptop: [docs/cloud.md](../docs/cloud.md).

Everything in this folder but this file is generated: edit the sources, then run `node claude/tools/build-cloud.mjs`.
