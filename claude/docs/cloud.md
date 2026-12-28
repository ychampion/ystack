# ystack in Claude's cloud sessions

Short version: turn on [`ystack-cloud`](../cloud/README.md). `ystack` and `ystack-core` install in a cloud container, but in the one we tested none of their mods started, and they carry no skills themselves.

## What we ran

In a Claude cloud container (Claude Code 2.1.358, December 28, 2026), each in a fresh config folder. A scripted stand-in played the model, so these runs show what Claude Code loads and what the hooks do, not how a model uses the skills.

| Tried | Result |
| --- | --- |
| `ystack-core` | Installs with its 14 mods. 0 of 14 load. |
| `ystack` | Installs with its 43 mods and `self-learning`. 0 of 43 mods load; `self-learning`'s commands and skill do. The 63 skills never arrive, because a mod installs them. |
| `./setup --host claude` | All 63 skills install and are listed. Their list adds about 25,500 characters to each call. |
| `ystack-cloud` | 16 skills listed, about 2,000 tokens by Claude Code's own estimate. A push carrying a key, an install of a made-up package and a force-push to `main` were each refused; an ordinary command ran. |

For every mod, Claude Code gave the same reason: "this process started in a tool server's container, so no hooks module loads in it". That is Claude Code's own rule for that kind of container, and no change to a mod gets past it.

Claude Code on the web may differ. [Its docs](https://code.claude.com/docs/en/plugins/mods/overview#where-mods-run) say a mod's hooks run in a cloud session when the plugin reaches it, and that what it draws doesn't appear in every one. We have not tested that. We also have not tested `ystack-cloud` switched on through a claude.ai account.

## Mods

What each mod would need, from the events it hooks and what it calls. This matters only where mods load.

| Group | Mods | In the cloud |
| --- | --- | --- |
| In `ystack-cloud` as scripts | `push-guard`, `package-bouncer`, `verify` | Work. Fewer rules than the mods: no allow command, npm and PyPI only, and `verify` is off by default |
| Act on prompts, tool calls or subagents | `assumptions-ledger`, `brief-linter`, `decision-inbox`, `iron-rules`, `lanes`, `loop-breaker`, `model-router`, `output-diet`, `pin`, `resource-signals`, `review-panel`, `slop-guard`, `spec-sharpener`, `test-guard`, `twins`, `undo`, `user-voice`, `visual-push` | Nothing in them needs a laptop, so they should work where mods load. Panes may not show, and settings or files they read must be in the repo |
| Send Claude back, or change the conversation | `context-meter`, `fresh-look`, `keep-going`, `night-shift`, `receipts` | Leave them out: the cloud app handles turns and context itself |
| Need files that outlive the session | `auto-claudeception`, `code-threads`, `memory-recall`, `model-checkup`, `operator-context`, `prompt-diet`, `session-board`, `session-recovery`, `transcript-compress`, `weekly-digest`, `ystack-setup`, `ystack-stats` | Laptop only: a cloud session starts without your logs, notes and settings, and its disk goes away |
| Need the app on your computer | `codex-ladder`, `image-theme`, `living-themes`, `owner-view`, `vault` | Laptop only: the Codex CLI, the desktop app's look, captions drawn in the transcript, and the system's key store |

## Skills

All 63 load. Every listed skill costs tokens on each call, so `ystack-cloud` carries the 16 that need only a repo and a shell.

| Left out | Why |
| --- | --- |
| `bun-playwright-runner-selection`, `cinematic-shot`, `clean-ui-shot`, `earshot`, `make-media`, `openbase`, `real-sound`, `taste`, `taste-skill`, `visualize` | Need a browser, media tools or a paid key, which a cloud session may not have |
| `multi-agent-windows-hazards`, `windows-bash-backslash-halving` | About Windows |
| `discover`, `idea-scout`, `sell`, `weekly`, `yc` | Keep their results in a founder folder that has to outlive the session |
| `interrogate`, `recall`, `subagent-report-recovery`, `ystack-upgrade` | Need a second model's CLI, your past sessions, or a ystack checkout |
| `arena`, `chores`, `codebase-design`, `design-principles`, `diagnosing-bugs`, `domain-modeling`, `empirical-research`, `eval-judge`, `eval-loop`, `grilling`, `improve-codebase-architecture`, `migrate-to-rust`, `pr`, `project-goals`, `prototype`, `research`, `retro`, `statechart`, `teach`, `to-questionnaire`, `to-spec`, `to-tickets`, `unhobble`, `wayfinder`, `wizard`, `writing-for-agents` | Nothing against them; left out to keep the list short |

### All 63 in Claude Code on the web

A cloud environment can run a setup script before Claude Code starts. This one installs every skill:

```bash
#!/bin/bash
[ -d ~/ystack ] || git clone --depth 1 https://github.com/ychampion/ystack.git ~/ystack
~/ystack/setup --host claude
```

Paste it into the environment's **Setup script** ([how](https://code.claude.com/docs/en/cloud-environments#setup-scripts)). Use this or `ystack-cloud`, not both, or skills are listed twice. The commands were run in a cloud container, not yet from an environment's own setup script.
