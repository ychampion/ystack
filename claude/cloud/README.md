# ystack-cloud

ystack for Claude's cloud sessions: Claude Code on the web, and chats and tasks that Claude runs in the cloud. One plugin, nothing else to install.

- **16 skills** that need only a repo and a shell: `agent-writing`, `blast-radius`, `debug-loop`, `dep-upgrade`, `flaky-test`, `grill`, `guardrails`, `migration-plan`, `perf-loop`, `postmortem`, `pr-proof`, `release-notes`, `repo-map`, `secure-diff`, `tdd`, `threat-model`. Their list adds about 2,000 tokens to each call.
- **`push-guard`**: stops a push that carries an API key, a repo made public, and a force-push to `main` or `master`.
- **`package-bouncer`**: stops packages that don't exist or have known security holes, and asks you about brand-new and look-alike ones (npm and PyPI).
- **`verify`**, off until you turn it on: when Claude edits code and runs no check, it is sent back once to run one. Set the environment variable `YSTACK_CLOUD_VERIFY=1` in your cloud environment.

The guards are plain Node scripts run by ordinary hooks, because Claude Code's mods don't load in every cloud session.

## Turn it on

1. Open [claude.ai/customize/plugins](https://claude.ai/customize/plugins).
2. Choose **Add**, then **Add marketplace**, and enter `ychampion/ystack`.
3. Open `ystack-cloud` and add it.
4. Start a new cloud session. Sessions that are already open don't pick it up.

A plugin on your claude.ai account also loads in Claude Code on your own computer. The guards do nothing there, since the mods do that job, but the skills would be listed twice. If you already have ystack on that computer, run `claude plugin disable ystack-cloud@synced` there once.

## Good to know

- There is no `/push-guard allow` here. To let one command through, run it yourself or turn the plugin off for that session.
- The guards catch honest mistakes and let a command through if they crash or a registry doesn't answer. They are not a security boundary.
- What else of ystack works in the cloud, and what stays on your laptop: [docs/cloud.md](../docs/cloud.md).

Everything in this folder but this file is generated: edit the sources, then run `node claude/tools/build-cloud.mjs`.
