# ystack in Claude's cloud sessions

Short version: turn on [`ystack-cloud`](../cloud/README.md). `ystack` and `ystack-core` install in a cloud container, but in the one we tested none of their mods started, and they carry no skills themselves.

## What we ran

In a Claude cloud container (Claude Code 2.1.358, December 28, 2026), each in a fresh config folder. A scripted stand-in played the model, so these runs show what Claude Code loads and what the hooks do, not how a model uses the skills.

| Tried | Result |
| --- | --- |
| `ystack-core` | Installs with its 14 mods. 0 of 14 load. |
| `ystack` | Installs with its 43 mods and `self-learning`. 0 of 43 mods load; `self-learning`'s commands and skill do. The 63 skills never arrive, because a mod installs them. |
| `./setup --host claude` | All 63 skills install and are listed. Their list adds about 25,500 characters to each call. |
| `ystack-cloud` | 42 skills, none listed: a small edit sends exactly as much as without the plugin. A push carrying a key, an install of a made-up package and a force-push to `main` were each refused; an ordinary command ran. |

For every mod, Claude Code gave the same reason: "this process started in a tool server's container, so no hooks module loads in it". That is Claude Code's own rule for that kind of container, and no change to a mod gets past it.

Claude Code on the web may differ. [Its docs](https://code.claude.com/docs/en/plugins/mods/overview#where-mods-run) say a mod's hooks run in a cloud session when the plugin reaches it, and that what it draws doesn't appear in every one. We have not tested that.

### Switched on through a claude.ai account

On December 29, 2026 we added `ystack-cloud` 0.2.0 at claude.ai/customize/plugins and used it in an ordinary cloud session, with a real model and no local setup:

| Tried | Result |
| --- | --- |
| A message with real work in it | The index showed up once |
| Opening a file in the library | Opened |
| Pushing a commit with a made-up AWS key, to a local throwaway repo | Refused, naming the file and line |
| Force-pushing to `main` there | Refused |
| Installing an npm package that doesn't exist | Refused |
| An ordinary push | Went through |
| The same test failing three times | Claude was pointed at `debug-loop` |

## Mods

What each mod would need, from the events it hooks and what it calls. This matters only where mods load.

| Group | Mods | In the cloud |
| --- | --- | --- |
| In `ystack-cloud` as scripts | `push-guard`, `package-bouncer`, `test-guard`, `verify` | Work. Fewer rules than the mods: no allow command, npm and PyPI only, `test-guard` takes your yes in the chat instead of a question, and `verify` is off by default |
| Act on prompts, tool calls or subagents | `assumptions-ledger`, `brief-linter`, `decision-inbox`, `iron-rules`, `lanes`, `loop-breaker`, `model-router`, `output-diet`, `pin`, `resource-signals`, `review-panel`, `slop-guard`, `spec-sharpener`, `twins`, `undo`, `user-voice`, `visual-push` | Nothing in them needs a laptop, so they should work where mods load. Panes may not show, and settings or files they read must be in the repo |
| Send Claude back, or change the conversation | `context-meter`, `fresh-look`, `keep-going`, `night-shift`, `receipts` | Leave them out: the cloud app handles turns and context itself |
| Need files that outlive the session | `auto-claudeception`, `code-threads`, `memory-recall`, `model-checkup`, `operator-context`, `prompt-diet`, `session-board`, `session-recovery`, `transcript-compress`, `weekly-digest`, `ystack-setup`, `ystack-stats` | Laptop only: a cloud session starts without your logs, notes and settings, and its disk goes away |
| Need the app on your computer | `codex-ladder`, `image-theme`, `living-themes`, `owner-view`, `vault` | Laptop only: the Codex CLI, the desktop app's look, captions drawn in the transcript, and the system's key store |

## Skills

`ystack-cloud` carries the 42 skills that need only a repo and a shell. They sit outside the folders Claude Code lists, so they cost nothing until the plugin's hook, which reads your message locally, points at one.

### What it costs, and how often the right one is picked

Measured on 240 messages written by separate Claude sessions that saw the skill descriptions but not the matcher: 120 long ones, and 120 short, casual ones of 2 to 11 words with typos. In each set, 60 call for a skill and 60 are everyday, a quarter or more of those near misses. The matcher was tuned on other messages. Tokens are characters divided by four.

| | Plain list, 30 skills | On demand, long messages | On demand, short messages |
| --- | --- | --- | --- |
| Needs a skill: named directly, about 50 tokens | - | 32 of 60 | 21 of 60 |
| Needs a skill: got the index, about 400 tokens once | - | 25 of 60 | 36 of 60 |
| Needs a skill: only a wrong one named | - | 3 of 60 | 0 of 60 |
| Needs a skill: got nothing | - | 0 of 60 | 3 of 60 |
| **Right skill within Claude's reach** | 60 of 60 on each set | 57 of 60 | 57 of 60 |
| Everyday message: 0 tokens | none (about 3,400 every time) | 37 of 60 | 41 of 60 |
| Everyday message: got the index or a wrong pointer | - | 23 of 60 | 19 of 60 |

- "Within reach" means the hook named the right skill or showed the index. Given the index alone, a Claude session picked the right skill for all 60 short messages that needed one and none for the 60 everyday ones, the same as with full descriptions.
- The hook leans towards showing the index, because silence means a skill nobody uses and the index is shown once. A session that does real work pays about 400 tokens, and it stays in the conversation as the plain list did from the start. A session of small edits and answers pays nothing.
- Matching words alone is not enough. On 240 messages phrased as differently as possible it named the right skill for only 77, which is why the index exists.
- `design-principles`, `empirical-research` and `project-goals` joined later. On 30 new messages that call for one of them, written the same way, the right one was within reach for 26. The numbers in the table didn't change.
- `launch-security` joined after that. None of the 240 messages calls for it, and it is named for none of them.
- Two full tries by a Claude agent, with a shorter list: it opened `flaky-test` for a test that kept going red, and opened nothing for a small script.

Some work turns out to need a skill halfway. The hook also names one, once each per session, when checks fail three times in a row, when a test fails and then passes with nothing changed in between, and when a database migration is written. These reach subagents too. We tested that they fire; how often they help is not measured.

Subagents don't see your message or the index, so Claude is told to put a skill's path in their brief. In claude.ai chat, where hooks don't run, the skills open only by hand, if at all.

### On your own computer

The same plugin works there, with the same costs. If ystack's setup already put the skills in `~/.claude/skills`, Claude Code lists them (nine with a description, the rest by name) and the plugin stays quiet about those. To switch Claude Code to on demand:

```bash
~/ystack/setup --host claude --uninstall
claude plugin install ystack-cloud --marketplace ychampion/ystack
```

What stays different: the 20 skills below aren't in the plugin, and the full mods run only where Claude Code loads them.

| Not in the plugin | Why |
| --- | --- |
| `bun-playwright-runner-selection`, `cinematic-shot`, `clean-ui-shot`, `earshot`, `make-media`, `openbase`, `real-sound`, `taste`, `taste-skill`, `visualize` | Need a browser, media tools or a paid key, which a cloud session may not have |
| `multi-agent-windows-hazards`, `windows-bash-backslash-halving` | About Windows |
| `discover`, `sell`, `weekly`, `yc` | Keep their results in a founder folder that has to outlive the session |
| `interrogate`, `statechart`, `subagent-report-recovery`, `ystack-upgrade` | Need a second model's CLI, Java, the session's own logs, or a ystack checkout |

### All 63 in Claude Code on the web

A cloud environment can run a setup script before Claude Code starts. This one installs every skill:

```bash
#!/bin/bash
[ -d ~/ystack ] || git clone --depth 1 https://github.com/ychampion/ystack.git ~/ystack
~/ystack/setup --host claude
```

Paste it into the environment's **Setup script** ([how](https://code.claude.com/docs/en/cloud-environments#setup-scripts)). Nine are listed with their description and the rest by name only. The commands were run in a cloud container, not yet from an environment's own setup script.
