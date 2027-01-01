# ystack

**Make your Claude Code limit last longer. See how much on your own logs first.**

```text
/plugin install ystack-stats --marketplace ychampion/ystack
/reload-plugins
/ystack-stats
```

It reads the last 14 days of Claude Code logs on your machine and shows what the same work would have used with ystack. Nothing leaves your machine and your setup stays as it is.

Then turn it on:

```text
/plugin install ystack-core --marketplace ychampion/ystack
```

### The same work, with and without

Your list of skills goes out with every call. `prompt-diet` sends the names, and Claude looks up the rest when it needs a skill. With 62 skills the list went from 20,687 characters to 1,309, and the first call of a session got 29% smaller.

<img src="claude/docs/clips/skills.gif" width="100%" alt="Side by side, the skill list Claude Code sends: 20,687 characters without ystack and 1,309 with it. The first call is 29% smaller.">

One run of 302 tests. `output-diet` gives Claude 8,506 characters of it instead of 16,719, and saves the full log to a file it can open.

<img src="claude/docs/clips/tests.gif" width="100%" alt="Side by side, the output of one npm test as Claude reads it: 16,719 characters without ystack and 8,506 with it, with the full log saved.">

[How the clips were recorded and the numbers counted](ops/readme-clips/README.md).

| What uses up your limit | What ystack does |
| --- | --- |
| Every call sends tools and skills you rarely use | `prompt-diet` lists them by name and loads them when they're needed. On one setup a call went from 59.2k tokens to 48.7k |
| A long chat is sent again on every turn | `context-meter` swaps it for a short handoff note when a phase of work is done |
| Easy subagent work runs at high effort | `model-router` gives each task the model and effort it needs |
| Long build and test logs | `output-diet` keeps the errors, shortens the rest and tells Claude where to find the full log |
| An agent repeats the same failing step | `loop-breaker` stops it and leaves you the decision |

On one heavy user's logs, 248,000 calls over two months, the median call went from 375k tokens of context to 189k as these went in. [The numbers and how they were measured](#what-the-logs-show).

The same install makes Claude finish properly: `verify` sends it back when it says "done" without running a check, `push-guard` stops a push that carries an API key, and `package-bouncer` stops an install of a package that doesn't exist.

There are more than 40 mods and 60 skills in all, and the skills work in Codex, OpenCode, Antigravity, Devin, Hermes, OpenClaw, Gemini CLI and [more](#other-agents) too. [The playbook](claude/docs/playbook.md) shows how one person runs agents with them, with numbers for each habit.

> **Early version (0.4).** It works and is used daily, and new mods and skills land often: see the [latest release](https://github.com/ychampion/ystack/releases/latest) and the [changelog](CHANGELOG.md). Installs that include the `ystack-setup` mod [update themselves](#update). Issues and requests are welcome.

## Install for Claude Code: start with the core

Mods load in Claude Code 2.1.287 and later: `claude --version` shows yours, `claude update` gets the newest.

At the prompt of a Claude Code terminal session:

```text
/plugin install ystack-core --marketplace ychampion/ystack
```

Or from a shell:

```bash
claude plugin install ystack-core --marketplace ychampion/ystack
```

<img src="claude/docs/clips/install.gif" width="100%" alt="A Claude Code terminal: one line installs ystack-core, then /ystack-setup opens a list of settings. One is ticked and applied, and an Undo button appears.">

`ystack-core` is the 14 mods that carry the measured savings and the guards: `ystack-stats`, `ystack-setup`, `context-meter`, `model-router`, `output-diet` and `prompt-diet` (usage); `brief-linter`, `loop-breaker`, `lanes`, `pin` and `memory-recall` (agents that keep to the work: clear briefs, no loops, parallel agents warned before they clash, rules that survive compaction, past lessons recalled on an error or when a task matches one); and `verify`, `push-guard` and `package-bouncer` (guards). Together they add a few seconds to start-up, and on one setup with a long skill list they sent about 18% less with every call (`prompt-diet` lists rarely used skills by name only and loads unused tools on demand). Restart Claude Code (or run `/reload-plugins`) to load them. Add any other mod on its own later (see [pick the mods you want](#or-pick-the-mods-you-want)).

### Everything, one line

```text
/plugin install ystack --marketplace ychampion/ystack
```

This installs all 44 mods plus the `self-learning` plugin, and on the first start the 68 skills too: `ystack-setup` clones ystack to `~/ystack` and runs its setup for every agent it finds (Claude Code, Codex, OpenCode, Antigravity, Devin), then says so in a toast. Restart Claude Code once more to use them. It needs git (and Git Bash on Windows); if `~/ystack` is already something else or the clone fails, it tells you and gives the command to run instead. It happens once: a skill you remove later stays removed. `ystack-core` and single mods don't install skills. Don't want one of them? `claude plugin uninstall <mod>` removes just that one. Mods with settings show a settings screen during install; change them later in `/config`.

Some mods act on their own from the start. For example, `context-meter` swaps a very long conversation for a short handoff note, `keep-going` sends Claude back to work when it offers to continue, and `push-guard` refuses risky pushes. Before installing everything, read [what changes when you install everything](claude/README.md#what-changes-when-you-install-everything), which also says how to turn each one off.

Anything new that changes how Claude works ships switched off, except [`test-guard`](claude/mods/test-guard/README.md) and [`push-guard`](claude/mods/push-guard/README.md)'s check on dev servers, which are on. `/ystack` lists these [extras](claude/docs/extras.md), what each costs and what we measured, and turns one on or off; `/ystack ideas on` shows you one line now and then about an extra that fits.

Then run `/ystack-stats` to see what ystack would have saved on your last two weeks of logs, and `/ystack-setup` to walk through the recommended settings. Nothing changes until you Apply.

In the Claude desktop app's Code tab, `/plugin` does not run: click + next to the prompt box, then Plugins, Add marketplace with `ychampion/ystack`, then Add plugin. A mod installed from a terminal at user scope also loads in the desktop app's local Code sessions. Mods run inside Claude Code; they don't run in claude.ai chat. For Claude's cloud sessions, use `ystack-cloud`.

### In Claude's cloud sessions

At [claude.ai/customize/plugins](https://claude.ai/customize/plugins): **Add**, **Add marketplace**, `ychampion/ystack`, then add `ystack-cloud` and start a new session. It brings 45 skills and the push, package and test guards in one plugin. The skills cost nothing until one may help: a small hook reads your message on the machine, and only then points Claude at the right one. How that was measured, and what stays on your laptop: [claude/docs/cloud.md](claude/docs/cloud.md).

## Or pick the mods you want

```text
/plugin install <mod> --marketplace ychampion/ystack
```

| Group | Mods |
| --- | --- |
| Start here | `ystack-stats` (your savings, from your own logs) · `ystack-setup` (recommended settings, one click each; `/ystack` turns extras on) · `model-checkup` (suggests `/doctor prompt-audit` on a model you haven't used before) |
| Guards | `push-guard` (keys in pushes, repos made public, force-pushes) · `verify` (no "done" without a real check) · `package-bouncer` (hallucinated or brand-new packages) · `undo` (puts back files a command deleted or overwrote; off until you turn it on) · `test-guard` (tests deleted, skipped or loosened without your say-so) · `receipts` (numbers without a source, changes left out of the report; off until you turn it on) · `vault` (API keys Claude uses but never sees) · `iron-rules` (your house rules on shell calls; off until you turn them on) · `slop-guard` (AI-made design tells) · `codex-ladder` (Codex effort ladder) |
| Delegation | `model-router` (right model and effort per subagent) · `decision-inbox` (agents keep going while your decisions wait) · `brief-linter` (complete subagent briefs) · `assumptions-ledger` (checks what subagents assumed) · `spec-sharpener` (pointed questions before big builds) · `review-panel` (parallel specialist review) |
| Long sessions | `context-meter` (handoffs and compaction at the right time) · `session-board` (every session on one board) · `session-recovery` (reopen sessions after a crash or restart) · `night-shift` (unattended task queue) · `loop-breaker` (stops going in circles) · `lanes` (several sessions, one repo) · `pin` (rules that survive compaction) · `keep-going` (no needless "want me to continue?") · `fresh-look` (Claude's own caution doesn't become your rules) · `resource-signals` (Claude sees the clock, the deadline, the context fill and how long nothing has shipped) |
| Cost | `prompt-diet` (what every turn sends) · `output-diet` (shorter build and test output) · `transcript-compress` (frees disk space by compressing old transcripts, losslessly) |
| Look | `visual-push` (visual work gets rendered, looked at and improved, not just written) · `living-themes` (animated desktop-app backdrops that react to Claude, the time and the season; `winter-cabin` also shows context fill and cache time) · `image-theme` (any picture you choose becomes your background, with theme colours taken from it) |
| For the owner | `owner-view` (plain-English captions, `/brief-me`) · `user-voice` (what users said, on feature requests) · `packs` (`#packs` opens the best references for one problem, like slow CI or a standout UI) · `operator-context` (your profile as facts) · `twins` (copies that fall behind) · `weekly-digest` (your week per repo, and decision dates that went by) |
| Learning | `code-threads` (`/why <file:line>`: the Claude conversation that wrote that code, what was asked and why) · `self-learning` (`/learn <topic>`: researches a technology's docs and writes a reusable skill) · `memory-recall` (past fixes on a failing tool call; a correction you had to repeat becomes a check; optionally, a search over every old session) · `auto-claudeception` (saves what a debugging session learned) |

Each mod is independent. What each one does, with its settings: [`claude/README.md`](claude/README.md).

## Update

ystack updates itself. With the `ystack-setup` mod installed (it comes with the bundle, `ystack-core` and the starter set), Claude Code checks for a newer ystack in the background:

- it pulls your checkout when the remote has something newer (fast-forward only; never over local changes, which it tells you about instead);
- it re-runs setup for every agent that already has ystack skills, so their copies follow too;
- it updates the installed ystack mods whose version changed.

When it checks depends on how you use ystack:

| Where | When |
| --- | --- |
| Claude Code in a terminal | Every start and every `/reload-plugins`. One line tells you what changed |
| T3 Code and other apps built on the Agent SDK | Once a day, about 20 seconds after a reply. Your next conversation has the new version |
| `claude -p`, scripts and CI | When you run `claude -p "/ystack-setup update"` |
| Guards added with `codex plugin` or `opencode plugin` | When you open Codex or OpenCode, which update them on their own. Codex then asks you to review the hooks again, and runs them once you have |
| Skills in every other agent, and the Antigravity and Devin guards | With Claude Code, as above. Without it, run `/ystack-upgrade` in the agent, or `cd ~/ystack && git pull --ff-only && ./setup --host installed` |

Restart or `/reload-plugins` to load updated mods. `/ystack-setup update` runs it now, in a terminal or an app. To turn it off, set the mod's `autoUpdate` option to off (`/plugin`, `ystack-setup`, Configure). Apps also leave ystack alone where `DISABLE_AUTOUPDATER`, `DISABLE_UPDATES` or `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` is set.

Or update by hand:

```bash
claude plugin marketplace update ystack
claude plugin update <mod>@ystack
```

To update every installed ystack mod at once (bash):

```bash
claude plugin marketplace update ystack && for m in $(claude plugin list | grep -o '[a-z0-9-]*@ystack'); do claude plugin update "$m"; done
```

Restart Claude Code after an update to load the new versions.

## Headless: `claude -p` and harnesses

ystack works when Claude Code runs headless: `claude -p`, the Agent SDK, and apps built on them such as T3 Code. Install it the same way; the harness runs the same Claude Code, so it loads the same mods and skills. An app that passes the Agent SDK its own `settingSources` has to include `user`, as T3 Code does. Updates work a little differently there: see [Update](#update).

Headless, the guards and rewrites work as usual (`push-guard`, `verify`, `package-bouncer`, `iron-rules`, `model-router` and the rest). What needs a person is skipped: panes and the prompt box don't exist, toasts and status lines arrive as `ui_toast` and `ui_status` events the harness can show or ignore, and no mod starts a turn of its own. `context-meter` doesn't hand off or compact by itself there, since an unasked turn would show up in the harness's chat; Claude Code's own auto-compaction still runs. Commands you type, such as `/review-panel` or `/queue`, work as they do in a terminal.

## Skills for Claude Code, Codex, OpenCode, Antigravity and Devin

```bash
git clone https://github.com/ychampion/ystack.git ~/ystack && ~/ystack/setup
```

Without a clone, for any agent that reads skills, pick the ones you want:

```bash
npx skills add ychampion/ystack
```

Eleven to start with, if you read only a few: `guardrails`, `pr-proof`, `debug-loop`, `grill`, `recall`, `interrogate`, `blast-radius`, `secure-diff`, `tdd`, `taste` and `openbase` (browser work through OpenBase; `npx @afterfault/openbase connect <agent> --local` adds its tools).

Setup installs every skill in `skills/` for each agent you have (Claude Code, Codex, OpenCode, Antigravity, Devin, Hermes, OpenClaw, Gemini CLI). For Antigravity it also installs the `ystack-guards` plugin into `~/.gemini/config/plugins`; quit the Antigravity app before updating or removing it, because the app keeps the folder open. For Devin (Devin Desktop and the `devin` CLI) it installs the same guards as a Devin plugin and registers it with `devin plugins install --local`, which needs the CLI logged in once (`devin auth login`); Desktop picks it up in its next session. Run it again to update them. Machine-specific values, including your git identity, thresholds, and paths, are settings you fill in at install.

On macOS and Linux, skills are symlinks into the checkout, so `git pull` updates them. On Windows (Git Bash), they are copies: re-run `./setup` after each pull, or use `/ystack-upgrade`.

| Flag | Does |
| --- | --- |
| `--host claude,codex,opencode,antigravity,devin,hermes,openclaw,gemini,shared` | Pick hosts (default: every host found on this machine; `all` for all but `shared`; `agy` is short for `antigravity`) |
| `--agents` | Also install the `opus-medium`, `opus-high`, and `haiku-max` subagent types into `~/.claude/agents` |
| `--mods` | Print the commands that add the marketplace and a starter set of mods; add `--yes` to run them |
| `--dry-run` | Show what would change without changing anything |
| `--uninstall` | Remove only what ystack installed |

Setup skips any skill or agent file that is yours, including a ystack skill you have edited, and tells you it skipped it. Use `--force` to replace it after moving your version to `~/.ystack-backup/`. If any step fails, setup names it and exits 1.

The starter mods are `ystack-stats`, `ystack-setup`, `context-meter`, `verify`, `push-guard`, and `model-router`.

After setup:

- Copy or merge [`claude/CLAUDE.starter.md`](claude/CLAUDE.starter.md) into `~/.claude/CLAUDE.md`. It holds the working rules and names the mod that enforces each one. Setup doesn't install it.
- Start each `codex exec` brief from [`codex/briefs/brief-template.md`](codex/briefs/brief-template.md).

Later, `/ystack-upgrade` pulls, re-runs setup for the same hosts, and updates installed mods.

### Codex, without a clone

```bash
codex plugin marketplace add ychampion/ystack
codex plugin add ystack-guards@ystack
codex plugin add ystack@ystack
```

`ystack-guards` adds push-guard, package-bouncer and verify as Codex hooks; Codex asks you to review them on its next start. `ystack` adds the skills: leave it out if you already ran `./setup`.

### Guards for OpenCode

```bash
opencode plugin add 'github:ychampion/ystack#main::path:opencode/plugins/ystack-guards'
```

push-guard and package-bouncer, before every shell command OpenCode runs.

### Other agents

`./setup` finds Hermes, OpenClaw and Gemini CLI by itself and installs the skills. The guards, push-guard and package-bouncer before every shell command, are one line each:

| Agent | Guards |
| --- | --- |
| Hermes | `hermes plugins install ychampion/ystack/hermes/plugins/ystack-guards --enable` |
| OpenClaw | `openclaw plugins install ~/ystack/openclaw/plugins/ystack-guards` |
| Gemini CLI | `gemini extensions install ~/ystack/gemini/extensions/ystack-guards` |

Cursor, GitHub Copilot, Pi, Cline, Goose, Amp and many others read skills from `~/.agents/skills`: `./setup --host shared` puts them there. Codex, OpenCode, Gemini CLI and OpenClaw read that folder besides their own, so use it for the agents that have no name of their own here.

Orca and T3 Code run the agents you already have. They need nothing more: each agent in them brings its own skills and guards.

## What's included

| Folder | For | Status |
| --- | --- | --- |
| [`claude/`](claude/) | Claude Code | 44 mods, the `ystack-cloud` plugin for cloud sessions, three subagent types, a starter `CLAUDE.md`, and measured write-ups in [`claude/docs/`](claude/docs/) |
| [`skills/`](skills/) | Claude Code, Codex, OpenCode, Antigravity (Gemini models, in the app and the `agy` CLI), Devin (Devin Desktop and the `devin` CLI), and other agents that read skills | 68 skills: browser work (`openbase`), the right MCP server for a project, or none (`mcp-directory`), engineering workflow (`packs`, `guardrails`, `pr-proof`, `blast-radius`, `interrogate`, `arena`, `recall`, `debug-loop`, `flaky-test`, `perf-loop`, `secure-diff`, `launch-security`, `migration-plan` and more), planning and agent-writing (`grill`, `agent-writing`, `eval-judge`), pages that let agents decide without you (`design-principles`, `project-goals`, `empirical-research`), ideas from live evidence (`idea-scout`), 18 picked from other open collections (`tdd`, `wayfinder`, `prototype`, `migrate-to-rust`…), design (`taste`), screenshots, film and sound, agent-ops fixes, fixes learned from your own sessions (`/ystack-improve`), founder work (discovery, sales, weekly review, YC) |
| [`antigravity/`](antigravity/plugins/ystack-guards/) | Antigravity (the app and the `agy` CLI) | `ystack-guards`, a plugin with three guards as Antigravity hooks: `push-guard` (no keys in a push, no repo made public, no force-push to `main`), `package-bouncer` (no made-up or brand-new packages) and `verify` (no "done" without a check). `./setup` installs it with the skills |
| [`devin/`](devin/plugins/ystack-guards/) | Devin (Devin Desktop and the `devin` CLI) | `ystack-guards` as a Devin plugin: the same three guards, as Devin hooks. `./setup --host devin` installs it with the skills and registers it with Devin |
| [`codex/`](codex/) | Codex CLI and app | `ystack-guards` as a Codex plugin: the same three guards, as Codex hooks. Also a brief template for unattended `codex exec` runs; pairs with the `codex-ladder` mod |
| [`opencode/`](opencode/plugins/ystack-guards/) | OpenCode | `ystack-guards` as an OpenCode plugin: push-guard and package-bouncer |
| [`hermes/`](hermes/plugins/ystack-guards/), [`openclaw/`](openclaw/plugins/ystack-guards/), [`gemini/`](gemini/extensions/ystack-guards/) | Hermes, OpenClaw, Gemini CLI | `ystack-guards` for each: push-guard and package-bouncer |
| [`evals/`](evals/) | Any agent, on Linux | Two finished examples of evals built to stay hard, with a runner that keeps the grader out of the agent's reach. The method is in the [`eval-loop`](skills/eval-loop/SKILL.md#evals-that-stay-hard) skill |
| [`ops/`](ops/) | Any Linux server | `security-sweep`: a weekly scan of OS packages, repos, and containers that installs only restart-free security patches and reports the rest |

Most agent stacks provide skills: written advice the model may or may not follow. ystack also has mods, which use hooks on tool calls, prompts, and subagent turns. Rules such as requiring a real check before reporting work done and checking for keys in pushed commits run as code every time, whether the model remembers them or not.

Guards cover keys pushed to a remote, private repos made public, force-pushes over `main`, and hallucinated packages installed. Decisions that need your input go to an inbox while the agent continues with its recommended default. The same skills work across Claude Code, Codex, OpenCode, Antigravity and Devin; Codex, Antigravity and Devin also get three of the guards as hooks, OpenCode, Hermes, OpenClaw and Gemini CLI two, and Codex a brief template and an effort ladder.

## What the logs show

These figures come from one heavy user's logs. The [long-session write-up](claude/docs/long-sessions.md) distinguishes measurements from replays and covers handoff versus compaction.

Across about 248,000 real API calls from September to November, usage per active hour fell from 38.4M to 8.3M input-token equivalents as the rules and mods went in, and median context per call halved from 375k to 189k. That is about 78% less per active hour and about 39% less per API call. The hourly figure also reflects fewer agents running at once, and only 37 hours of the earliest logs survive. Treat 78% as the upper end and 39% per call as the firm floor. See the [full table](claude/docs/long-sessions.md#before-and-after-on-real-usage).

Subagents accounted for 73% of usage, and six sessions running for days near the compaction limit accounted for 91%. The mods' own prompt text was 0.3%.

Replaying those 14 days with handoffs at 252k and subagents compacting at 250k reduced usage from 1.90B to 1.61B input-token equivalents, a saving of about 15%. `context-meter` does this by itself between turns, without `/clear`: it hands off at the end of a phase, and when you step away it compacts if work is half done or hands off if it isn't.

Agent-team idle pings accounted for 32% of one 9-day session. High-effort subagents accounted for 59% of one day, mostly on work medium effort handles. `/ystack-setup` offers fixes for both settings; `model-router` enforces them per task.

In a later week (about 42,000 API calls), two orchestrator sessions made 83% of usage. The cause was how long their subagents lived, not how many there were: agents ran 21 to 48 hours near 200k context and kept receiving new work by message. The starter `CLAUDE.md` now caps concurrent agents and gives each slice a fresh agent, and the `opus-medium` and `opus-high` agent files drop the skill and agent listings (`disallowedTools: Skill, Agent`), which cut a subagent's starting context from 40.1k to 21.3k tokens on every call.

On one mod, an independent review found three bugs that 12 passing tests missed. Any of the three could lose a conversation. The review loop is documented, and the mods enforce parts of it.

You can also use [`claude/tools/usage-report.py`](claude/tools/usage-report.py) to get the same usage numbers from your own logs:

```bash
python claude/tools/usage-report.py --days 14
```

## Contributing

Issues and pull requests are welcome: [CONTRIBUTING.md](CONTRIBUTING.md) has the test commands.

## Security and privacy

ystack has no server and no telemetry. [PRIVACY.md](PRIVACY.md) lists what it reads, saves and connects to, and [SECURITY.md](SECURITY.md) says how to report a problem privately.

## License

MIT. See [LICENSE](LICENSE). Skills adapted from other authors (`cinematic-shot`, `clean-ui-shot`, `earshot`, `real-sound`, `taste-skill`) keep their own MIT licence and credits in their folders; `openbase` and `migrate-to-rust` keep their Apache-2.0 licence.
