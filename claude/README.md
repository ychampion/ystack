# Claude Code mods

Mods are Claude Code plugins built from function hooks: they sit on tool calls, prompts, subagent turns and the UI, so a rule is enforced, not just written in CLAUDE.md and hoped for. Each mod is independent; install only the ones you want.

The 14 to start with are the `ystack-core` bundle (`/plugin install ystack-core --marketplace ychampion/ystack`); the top-level [README](../README.md#install-for-claude-code-start-with-the-core) lists them.

All of them, in one line:

```
/plugin install ystack --marketplace ychampion/ystack
```

Several mods act on their own once installed: see [What changes when you install everything](#what-changes-when-you-install-everything) first.

Or one at a time:

```
/plugin install <mod> --marketplace ychampion/ystack
```

In the desktop app's Code tab: + next to the prompt box → Plugins → Add marketplace `ychampion/ystack` → Add plugin.

## In the cloud

Mods don't load in every Claude cloud session. [`ystack-cloud`](cloud/README.md) is one plugin with 43 skills, loaded only when a message calls for one, and the push, package and test guards as plain scripts. What was tested, mod by mod and skill by skill: [docs/cloud.md](docs/cloud.md).

## Extras: off until you turn them on

What changes Claude's behaviour and is new ships switched off: `/ystack` lists these extras and what is on, `/ystack on <id>` turns one on, and `/ystack ideas on` shows you one line now and then about one that fits (at most one a day, no tokens). What each does, costs and measured: [docs/extras.md](docs/extras.md). `/ystack doctor` finds settings that look right and do nothing, such as an `AGENTS.md` Claude never reads.

## What changes when you install everything

Most mods wait for a command (`/handoff`, `/why`, `/diet`, `/queue`, …). The ones below act by themselves as soon as they are installed. Read this list before you install the whole bundle: each one is useful, but some of them change how a session behaves, and you should know which is which.

**Changes your conversation or Claude's turns**

| Mod | What you'll notice | Turn it off |
| --- | --- | --- |
| `context-meter` | Once a conversation passes about 250k tokens, it swaps the conversation, between turns, for a short handoff note plus Claude's last reply. That happens after a push or merge, when a session is running on its own, or after 50 idle minutes if Claude Code's own idle compaction hasn't already shrunk it. If you didn't expect it, it looks like your chat was replaced. The note is saved in `~/.claude/plans/`. | `autoHandoff` off (keeps `/handoff` and `/ctx`), or raise `handoffAt` |
| `keep-going` | When Claude ends a turn by offering safe, in-scope work ("want me to continue?"), it sends Claude back to do it. At most twice per request, with a toast each time. | `enabled` off |
| `fresh-look` | Refuses an edit to `CLAUDE.md`, `AGENTS.md` or a memory note that adds a rule holding later sessions back ("always ask first", "never touch X") which you never asked for, and has Claude write what happened instead. When Claude ends a turn having held back, a fresh copy of the same model decides whether anything you said requires it (one small extra call); if not, Claude is sent back once. After your second plain "yes" to the same step (commit, push, merge, deploy) in a folder, it suggests a `/go-ahead` so you can say it once. | `writeGate`, `heldBack`, `framing`, `goAhead` |
| `visual-push` | The first time you ask for something to look at (a 3D scene, animation, chart, infographic, page, game), adds a note that has Claude render it, look, fix the worst part and get a fresh critic before it stops. Those requests take longer and use more output tokens. | `enabled` off, or say "quick" or "rough" in the request |
| `spec-sharpener` | On a large, open-ended build request, Claude asks 3-4 questions before it starts. | `/sharpen off` |
| `verify` | Holds Claude, and every subagent, when it says "done" after editing without running a check, and sends it back to run one. | disable the mod |
| `loop-breaker` | When an agent repeats the same failure with nothing changed in between, it adds a note, then gets a second opinion from the same model (one extra call), then stops the agent and leaves you a decision in the inbox. A stopped agent can still read and answer you; type anything in its session ("continue" is enough) to let it go on. | `secondOpinion` off, or raise `repeats` |
| `brief-linter` | Adds missing requirements to every subagent brief: a real check, long output to a file, an "Assumptions I made" section, a loop cap. | disable the mod |
| `assumptions-ledger` | Hands each subagent's assumptions to the main Claude to check. | disable the mod |
| `model-router` | Sets the effort for `general-purpose` subagents that don't name their own (high for reviews, security and hard bugs, medium for builds) and puts lookups and log triage on the fast model (`haiku`). It picks no other model until you set `strongModel`. A model or effort you set yourself is kept unless you turn on `enforce`. Holds subagents to 4 at once; asking for a number ("use 8 agents") raises it for the session. | `maxAgents: 0` lifts the limit; or disable the mod |

**Stops or holds back commands**

| Mod | What you'll notice | Turn it off |
| --- | --- | --- |
| `push-guard` | Refuses a push or commit that holds an API key, making a repo public, force-pushing to `main`/`master`, and deleting remote branches or repos. `/push-guard allow` lets one through. | `mode` → `warn` |
| `package-bouncer` | Stops installs of packages that don't exist, are younger than 14 days, look like a popular name, are known malware, or have a security hole that a newer version fixes. `/allow-package` lets one through. | `minAgeDays` 0 for the age check, or disable the mod |
| `test-guard` | Holds back a change that deletes, skips or loosens a test until you allow it: in the question it shows, in the chat ("yes, skip it"), or with `/test-guard allow`. A test you asked to remove goes without a question. `.only` is stopped at the commit and at the end of the turn. | `tamper` off |
| `slop-guard` | Flags AI-design tells in UI edits; four unmistakable ones (gradient text, glows, banned fonts, fake content) hold the turn until they're fixed or explained. | `enabled` off, or `ruleLevels` per rule |
| `iron-rules` | Off by default. The one exception: it always blocks nested Windows shell deletes (`cmd /c rmdir` inside PowerShell), whose quoting breaks. | — |

**Changes what Claude reads or what you see**

| Mod | What you'll notice | Turn it off |
| --- | --- | --- |
| `output-diet` | Build, install and test output over 150 lines is shortened before Claude reads it; errors are kept and the full output is saved to a file. When Claude Code has already cut a failed command's output, Claude is told so and how to get the rest. | `enabled` off |
| `owner-view` | A plain-English caption under each tool row (a small, capped model call for commands it doesn't recognize), a "while you were away" brief after 45 idle minutes, and a suggested next step in the prompt box. | `captions`, `suggestions` off, or raise `awayMinutes` |
| `transcript-compress` | At most once a week, when 500 MB or more of old transcripts are waiting, a one-line note lets Claude suggest compressing them at a break between tasks. Nothing is compressed unless you say yes, type `/compress-transcripts`, or turn on "Always on". | `suggestAtMB` 0 |
| `memory-recall` | When a tool call fails, points Claude at the memory note or skill that matches the error, preferring this project's notes and your general ones. When a request you type clearly matches a note, points at it too (at most 3 notes, nothing on weak matches), and says so when files the note names are gone. When you repeat a correction a note already covers, it has Claude propose a test, hook or rule instead of another note. | `recallOnPrompt` off, or disable the mod |
| `resource-signals` | Adds one short line to each prompt you send, and every 10 minutes or so to a tool result during a long turn: the local time, how long the session has run, how full the context is and, once you set one, the deadline and the time left. After each full hour of work with no commit, push, PR or deploy it adds that. Subagents get it only when there is a deadline. On Windows it looks at memory once after a session opens, and again only when a program or hook fails to start (at most once per 30 minutes, never on a timer); when memory is low or one Windows service holds over 3 GB, you get a toast and Claude a line naming what uses it. It never stops or limits anything. | `enabled` off, or raise `everyMinutes`; `lowMemoryGB` 0 for no memory check |
| `ystack-setup` | At each start and `/reload-plugins`, updates ystack in the background (pulls the checkout, refreshes the skills, updates the mods) and says in a toast what changed. In apps built on the Agent SDK, such as T3 Code, it does so once a day after a reply; one-shot `claude -p` runs and CI update only with `claude -p "/ystack-setup update"`. With the full `ystack` bundle and no ystack skills yet, the first start also clones ystack to `~/ystack` and installs its skills for every agent it finds; once only, so a skill you remove stays removed. | `autoUpdate` off (set it before the first start to skip the skill install too) |
| `session-recovery`, `model-checkup`, `auto-claudeception`, `pin` | Only suggest something in a toast or the prompt box (reopen crashed sessions, run a prompt audit, save a skill, pin a rule). They never act on their own. | disable the mod |

**Off until you set them up:** `living-themes` (nothing shows until you pick a theme with `/live-theme`), `image-theme` (nothing changes until you pick a picture with `/image-theme`), `iron-rules`, `user-voice` (needs a notes folder), `operator-context` (needs a profile file), `twins` (needs a `twins.json`), `verify`'s live test runner, the `weekly-digest` options that send anything.

Settings are in `/config` under each mod's name. To disable a mod: `/plugin` → Installed → pick it, or `claude plugin disable <mod>@ystack`. If you only want some of the mods, skip the bundle and install the ones you want one at a time.

## Start here

| Mod | What it does | Settings |
| --- | --- | --- |
| `ystack-stats` | Shows what ystack saves, from your own logs, on day one. `/ystack-stats` re-prices your last two weeks of real API calls under ystack's handoff and compaction rules (on one heavy user's logs: 15% less), and once you've used ystack a few days it compares real usage per active hour before and after you installed it. Logs are read locally and cached; `/ystack-stats share` gives a paste-ready summary with numbers only. | `days` (14) |
| `ystack-setup` | A checklist of the Claude Code settings that measured well: compaction windows, two subagent types that compact at 250k, agent teams off, a default subagent model, and pinned model ids (`ANTHROPIC_DEFAULT_*_MODEL`) that no longer match the model you run. Each item says what changes, why, the measured gain, and whether you already have it. Nothing changes until you tick and press Apply; every file is backed up and Undo puts it back. `/ystack-setup check` prints the same for scripts. Why each one: [docs/settings.md](docs/settings.md). It also keeps ystack current: at each start and `/reload-plugins` it pulls a newer checkout (fast-forward only, never over local changes), re-runs setup for the agents that have ystack, and updates the installed ystack mods, then says in one line what changed; `/ystack-setup update` runs it now. With the full `ystack` bundle and no ystack skills yet, the first start clones ystack to `~/ystack` and installs its skills for every agent it finds (once). | `haikuModel`, `autoUpdate` (on) |
| `model-checkup` | The first time you use a model you haven't used before, suggests `/doctor prompt-audit` (Tab to take it), Claude Code's own check of your CLAUDE.md, skills and agents for wording that works against that model. Also says when a pinned model id keeps your subagents on the older one. Once per model; running the audit yourself counts. | — |

Measured write-ups behind the mods are in [docs/](docs/).

Also in this folder: [`agents/`](agents/) holds the `opus-medium`, `opus-high` and `haiku-max` subagent types (`./setup --agents` installs them; the opus ones are the same files `ystack-setup` writes, and a test keeps them identical), and [`CLAUDE.starter.md`](CLAUDE.starter.md) is a starter `CLAUDE.md` whose rules each name the mod that enforces them.

## Guards

| Mod | What it does | Settings |
| --- | --- | --- |
| `iron-rules` | Your house rules on shell calls, each **off until you turn it on** in `/config`: `npm`/`npx` → `bun`/`bunx`, your commit identity on every commit, no AI attribution in commits and PRs, nested `cmd /c rmdir` blocked on Windows. Claude is told the rules up front and the identity is set in git's environment. A command that still breaks a rule is sent back with the corrected one and never changed behind auto mode's back, which would get it refused. | `gitName`, `gitEmail` (identity is added only when both are set), `useBun`, `noAttribution` |
| `verify` | A gate for the main loop and every subagent: no "done" without a real check. Optionally runs only the tests related to each edit in the background and reports failures as they happen; that runs the project's own test scripts without a prompt, so it is off until you turn it on, and only covers projects inside the session's folder. | `liveTests` (or `/live-tests on` per session) |
| `codex-ladder` | For people who drive the Codex CLI from Claude: keeps each run on an effort ladder (escalate a tier instead of retrying the same one, `max` only after `/codex-allow-max`), and checks briefs for DONE criteria, verification and a stop condition. | `defaultEffort`, `briefTemplate`, `blockFastTier` |
| `package-bouncer` | Checks every package install (npm, bun, pnpm, yarn, pip, uv, pipx, cargo, go, gem, composer) against the registry and OSV before it runs. Stops made-up names, known-vulnerable versions, releases younger than the minimum age, look-alikes of popular packages and names it can't read; warns on low downloads and npm install scripts. `/allow-package eco:NAME` (e.g. `npm:left-pad`, `pypi:my_pkg`) lets one through for the session; a bare `NAME` applies to the ecosystem where it was last stopped. | `minAgeDays` (14), `minWeeklyDownloads` (500), `failClosed` |
| `undo` | `/rewind` can't bring back what a shell command deleted or overwrote. This saves the project's files, untracked ones included, in a private store before Claude changes things and before commands like `rm -rf` or `git reset --hard`; `/undo-files` lists the snapshots, shows what changed and puts files back. Ignored files, big files and files that look like keys are never saved. Off until you turn it on. | `snapshots` |
| `test-guard` | A change that makes a test check less (deleted, skipped, an assertion removed or loosened) waits until you agree. You're asked on the spot; if nobody is there, Claude leaves the test alone and tells you at the end. New expected values, renames, splits, moves, and tests that go with their code pass. A second option, off until you turn it on, breaks the new code in small ways, in a copy, and tells Claude which breaks its new tests missed; it runs your tests without asking. | `tamper`, `mutants` |
| `receipts` | Off until you turn it on. Sends Claude back once when its final message gives a measured number nothing in the session shows, or leaves out a deletion or a removed check. | `numbers`, `disclose` |
| `vault` | Lets Claude use API keys without seeing them. `/vault add NAME` saves a key to the OS keychain (Windows DPAPI, Linux secret-tool, else a 0600 file); Claude writes `"$(vault-key NAME)"` (Bash or PowerShell), the command runs exactly as written so auto mode can review it, the key reaches only that command through an environment variable the `vault-key` helper reads, and it is hidden again in everything Claude reads and in the transcript. Writing a key into a file is refused. Refusing file tools on the store folder (checked on the resolved path, however it is spelled) is a second layer; hiding the keys in everything Claude reads is the main protection. | — |
| `slop-guard` | Checks design edits (CSS, TSX, HTML, Vue, Svelte, Astro, Tailwind classes) for the tells of AI-made design and reports them to Claude with line numbers; blocks only the unmistakable ones (gradient text, glows, banned fonts, fake content) until fixed or explained. Pairs with the `taste` skill. | per-rule overrides, extra banned fonts |
| `push-guard` | Stops Claude and its subagents before the git mistakes you can't take back: committing or pushing an API key (it names the file and kind, never the value), making a private repo public, force-pushing over `main`, deleting a remote branch or repo. When it can't tell which repo or branch a command hits (a `cd "$VAR"`, a request body it can't read), it refuses rather than guess. Each stop says why and what to do instead; only you can let one through, with `/push-guard allow`. | `mode` (`block` or `warn`), `protectedBranches`, `protectedRepos`, `allowPaths` |

`codex-ladder` reads effort from the command line; an effort it cannot read counts as `max`. It is a guardrail against mistakes, not a security boundary: a Codex profile or `~/.codex/config.toml` can set effort without the command showing it. The same goes for `package-bouncer`: it catches honest mistakes, not deliberate evasion (`eval`, scripts).

## Delegation

| Mod | What it does | Works with |
| --- | --- | --- |
| `brief-linter` | Appends any missing standing requirements to every subagent brief: verify with a real check, long output to a file, an "Assumptions I made" section, a loop cap, and the decision inbox for owner calls. | `assumptions-ledger`, `decision-inbox` |
| `assumptions-ledger` | Reads each subagent's "Assumptions I made" and hands them to the main Claude to check. Technical ones it settles itself; only product or business calls go to you, through the decision inbox. `/assumptions` shows the log: **Wrong** tells Claude one is wrong, **✕** drops it and sends nothing. | `brief-linter`, `decision-inbox` |
| `decision-inbox` | A non-blocking `ask` tool: an agent records a decision that is yours, takes its recommended default and keeps working. `/inbox` lists them with plain-language context, from every session; answer in any of them, or press **✕** to keep the default and send nothing. Only the session that asked receives the answer: it collects it itself, so nothing is sent between sessions, a different permission mode doesn't hold it up, and a closed session gets it when resumed. | — |
| `spec-sharpener` | On a large, open-ended build request, has Claude ask 3-4 pointed questions before it starts. `/sharpen on\|off`. | — |
| `review-panel` | `/review-panel` picks specialist reviewers from the diff and runs them in parallel, then verifies their findings. | the `pr-review-toolkit` and `compound-engineering` plugins |
| `model-router` | Gives every subagent the model and effort your rules call for: reviews, security and hard bugs on the strong model at high effort, builds at medium, lookups and log triage on the fast model. Swaps out models you've banned, respects explicit choices unless you set `enforce`. Holds subagents to `maxAgents` at once (4) until you ask for more. `/model-router` shows the last 20 decisions and why. | `maxAgents`, `strongModel`, `fastModel`, `reviewTier`, `bannedModels`, `enforce`, `classifier` |

## Long sessions

| Mod | What it does | Settings |
| --- | --- | --- |
| `context-meter` | `/handoff` writes a handoff in one turn and swaps the conversation in place for it: no `/clear`, and background agents keep reporting. It also acts by itself between turns: it hands off after a push or merge on a big context and when a session is running on its own on agent reports, and shortly before the prompt cache lapses on an idle one (timed from the expiry Claude Code reports; a 5-minute cache is left alone) it compacts if work is half done or hands off if not. Speaks once at the handoff mark and near usage limits; `/ctx` shows size, limits, cost and the minutes left on the prompt cache. Why, with measured numbers: [docs/long-sessions.md](docs/long-sessions.md). | `handoffAt`, `compactAt`, `handoffDir`, `autoHandoff`, `pace`, `idleAction` |
| `night-shift` | `/queue add <task>`, then `/queue start [HH:MM]`: runs queued tasks one at a time unattended, with soft budgets, a pause at rate limits, compaction between tasks and a morning report. | uses `decision-inbox` |
| `session-recovery` | After a restart or crash, offers to reopen every Claude session that was running, each resumed in its own Windows Terminal tab (tmux on Linux). `/recover`. | — |
| `loop-breaker` | Notices when the main session or a subagent goes in circles (the same failure with nothing changed in between, an edit undone and redone). First a note, then a second opinion from the same model with no history, then it stops the agent and leaves you a decision in the inbox. Repeating on purpose is fine: reruns after a change, a flaky test run many times, a stress loop. Only your own message lifts a stop, not one passed on by another session. | `repeats` (3), `secondOpinion` |
| `lanes` | Several sessions, or one session's parallel subagents, in one repo: warns when another session or agent holds a file you edit, tells both sides early when two worktrees change the same file (each subagent counts as its own lane), and holds back git commands that hit shared state (stash, reset --hard, clean, gc, removing a worktree in use). `/lanes`. | `block` |
| `pin` | `/pin <rule>` keeps a rule word for word through every compaction (`--project` keeps it for this folder); session pins also come back on `/resume`, a fork or `/branch`, and follow `/rewind`. Memory holds facts for all future sessions; pins are exact rules that must survive compaction. Suggests pins, never pins by itself. | — |
| `keep-going` | When Claude stops to offer in-scope, reversible work it could just do ("want me to continue?"), sends it back to work. Never for real decisions, risky or outward steps, or finished work. At most twice per request, with a toast each time. `factory` (off) goes further: every technical decision is Claude's (design, library, order of steps, local commits, the next phase of agreed work). It takes the option it recommends and lists it under "Decisions I made", and a question dialog about such things is answered with "decide it yourself". You still get every question about direction, money, publishing, pushing, deploying or deleting; a word list keeps the usual ones from ever reaching the model that judges the rest, and Claude Code's permissions apply as always. | `enabled`, `maxNudges`, `factory` (off) |
| `fresh-look` | Keeps Claude's own caution from hardening into your rules. Three parts: a rule Claude makes up that would hold later sessions back is refused at the edit, with what to write instead (rules you gave, technical hazards and safety rules pass); a paragraph tells it and every subagent that notes, old plans and other agents' warnings are information to check while your words are the rules, to name what forbids a step before calling it forbidden, and to hold back only for real harm; and a stop out of caution gets a second opinion from the same model with no history. `/go-ahead commit, push and deploy this site once the tests pass` is a yes you give once, in your own words, for this folder (`--everywhere` for all): Claude is told it at the start of each session and after a compaction, and stops asking for what it names. Subagents get it too, unless you typed something that may limit it. It covers nothing else, a failed check still stops, and only you can give one: `claude -p`, plugins and other sessions are refused. `/go-ahead` lists them, `/go-ahead remove 1` takes one back. `/fresh-look` lists rules already in your notes that nothing ties to you. Only the edit tools are checked, not files written from a shell. Measured in [docs/unhobble.md](docs/unhobble.md#caution). | `writeGate`, `framing`, `heldBack`, `goAhead` |
| `resource-signals` | Shows Claude the clock, the time a run has left and the context fill, so it plans the work to fit instead of starting what it can't finish or stopping with time to spare. A short line with each prompt, then on a tool result every `everyMinutes` (more often near a deadline). Set a deadline with `/deadline 45m`, `/deadline 17:30` or `/deadline off`; for headless runs `CLAUDE_DEADLINE=45m claude -p ...`; or `deadlineMinutes` from session start. Once per hour of work with nothing committed, pushed or deployed, the line says so. `tokensLeft` (off) adds `tokens remaining: N` to every tool result. On Windows, when hooks and commands fail as they start because memory ran out (odd exit codes, `uv_spawn`, "Resource temporarily unavailable"), it says so and names the biggest users, so nobody debugs the hooks. Measured: [docs/unhobble.md](docs/unhobble.md). | `enabled`, `everyMinutes` (10), `deadlineMinutes` (0), `showContext`, `showLanded`, `tokensLeft` (off), `lowMemoryGB` (6) |
| `session-board` | `/sessions`: every Claude session from today on one board, costliest first: context size (with "handoff due"), today's usage, idle time, subagents, the last thing it said. Copy any session's resume command, or ask a running one to hand off with one press (the session needs `context-meter` for that). | `hours`, `handoffAt` |

## Cost

| Mod | What it does | Settings |
| --- | --- | --- |
| `prompt-diet` | `/diet` shows what every turn sends, largest first, and which tools, skills and agent types you actually use. Load rarely used tools on demand, leave out noisy reminders, or shorten the skill and agent listings, the deferred-tool list and the instructions of MCP servers you don't use; nothing becomes unreachable (`find_skill` returns any full description or instructions, tool search finds every deferred tool), decisions hold for the session so the prompt cache stays intact, and `/diet restore` undoes it. Interactive sessions and headless runs keep separate histories. All of it is on by default: on one setup with a long skill list, shortening the skill listing and loading unused tools on demand cut every call by 10.6k tokens (59.2k to 48.7k), and the listing shortening in 0.2.0 took a `claude -p` start from 48.2k to 41.9k (36.1k once the agent listing is shortened too). | `autoDefer` (on), `unusedSessions` (20), `compactSkills` (on), `compactListings` (on) |
| `transcript-compress` | Compresses Claude transcripts older than a week, in place and lossless, to win back disk space (a heavy user's history runs to gigabytes). Windows and macOS use the file system's own compression, so files stay readable and `/resume` still works; Linux uses gzip, and `/compress-transcripts restore <session-id>` brings one back. Off by default: when 500 MB or more is waiting it lets Claude suggest a run once, at a break between tasks, and runs only on your yes or `/compress-transcripts`. Turn on "Always on" to have it run by itself, at most once a day. `/compress-transcripts status` shows what's waiting. | `autoCompress` (off), `minAgeDays` (7), `suggestAtMB` (500) |
| `output-diet` | Shortens long build, install, test and lint output before Claude reads it: strips progress bars, collapses repeats, keeps every error with context. Everything else (file reads, diffs, searches, queries, scripts) passes through whole, and the full output is saved to a file Claude can read. When a long command fails, Claude Code cuts its output before any mod sees it; Claude is then told that errors can be missing and how to get them all. `/output-diet`. | `enabled`, `maxLines` (150) |

## For the owner

| Mod | What it does | Settings |
| --- | --- | --- |
| `owner-view` | Plain-English captions under tool rows; `/brief-me` (done, left, risky, needs you) written cheaply from a cache-read fork and shown by itself after a break; a Plan › Build › Review › Test › Ship strip with what the change still needs before it ships, offered as the Tab suggestion. | `captions`, `awayMinutes` (45), `suggestions` |
| `user-voice` | Does nothing until you have a notes folder (`evidenceDir`). Then, on a feature request, it adds matching quotes from your notes on what users said; on a rough one, Claude proposes 2-3 concrete versions and asks once before building. "Just do it" skips that. Works alongside `spec-sharpener`. `/user-voice`. | `evidenceDir`, `maxQuotes`, `proposeFirst` |
| `operator-context` | Gives Claude your own profile (who you are, what you own, what you authorize) as facts for its judgment that never override safety rules; lines that try to switch safety off are dropped and shown to you. `/operator`. | `profileFile`, `subagents` |
| `twins` | Tells you when one of two copies (a live copy and a shared one, code and docs) falls behind after an edit. Never edits and never prompts Claude by itself; only `/twins sync <name>` asks Claude to port the change. | `twinsFile` (+ `~/.claude/twins.json`) |
| `weekly-digest` | `/digest`: a plain summary of your week per repo: what shipped (merged PRs, pushed commits), what's in flight, what's waiting on you in the decision inbox, and the time and tokens each repo took. Saved as a local markdown file. Nothing leaves your machine unless you turn on `polish`, which sends folder paths, commit and PR titles and waiting decisions to a small model to write a short team or investor update. If you keep a founder hub (the `weekly` skill), it also tells you once a day when a pass or kill date in `bottleneck.md` has gone by without a decision. | `digestDir`, `extraRepos`, `authorEmails`, `polish`, `decisionDates` |

## Look

| Mod | What it does | Settings |
| --- | --- | --- |
| `visual-push` | Gets Claude's best visual work instead of its first version: on a request for something people will look at, asks for a look-and-fix loop on rendered pictures, a fresh critic, and one more full pass, with no round limit unless you set one. Left alone: code work on visual things, questions, and anything you call quick or rough. Pairs with the `visualize` skill. | `enabled` |
| `living-themes` | Animated backdrops behind the chat in the desktop app that react to what Claude is doing and to your time of day and season. Fourteen scenes: glyph-tile sharks, a lighthouse, a pixel city, a tree through the seasons, a tide clock, a night reef, a forge, a radar scope, a rainy window, a mission chart, a cottage garden, a desert caravan, a winter cabin and first snow. The winter cabin and first snow also show the session itself: a robin's sign reads how full the context is while snow piles on the tree and buries the snowman (a compaction clears it), and a candle burns down with the minutes left on the prompt cache. First snow is that idea alone: a snowbank that rises across the window as the context fills. Each shows thinking, running tools, each subagent (a boat, a drone, a fish, a camel...), a failed tool (a storm, red silt, a red contact) and a merge or passing tests (a calm sea, fireworks, a bloom); "auto" scenes are light by day and dark at night and switch the app with them. `/live-theme` picks one for every session (or `session` for this one); `/live-theme calm on` keeps only time and season. Built on Anthropic's theme-examples (Apache-2.0, see its `NOTICE.md`). | `utcOffset`, `hemisphere`, `reactToAgent`, `cacheMinutes` (60; used only when Claude Code reports no cache figures, before 2.1.333) |
| `image-theme` | `/image-theme` opens a file picker (or give a path); the picture becomes the desktop app's background and the theme's colours come from it: its base hue tints the surfaces, its strongest colour becomes the accent, and a dark picture gives a dark theme. A light veil keeps text readable, and on Windows a frosted column fades in behind the chat. Also works when you ask Claude ("make this photo my theme"). `/image-theme off` goes back to your own theme. Needs ImageMagick on Linux. Use one theme mod at a time. | `veil` (0.2), `frostedColumn` (on) |

## Learning

| Mod | What it does | Works with |
| --- | --- | --- |
| `code-threads` | Traces code back to the conversation that wrote it. Each commit Claude makes is linked, on your machine only, to the prompts that asked for it and the reasoning just before it; nothing goes into git history. `/why <file>[:line]` lists the commits that shaped that line, newest first, each with what was asked, why, and the session to reopen. Claude can call the same lookup as a tool before changing code whose intent is unclear. | — |
| `self-learning` | `/learn <topic>` researches a technology from its official docs, checks facts across several sources, asks what to focus on when the topic is broad, and writes a reusable skill (install, examples, pitfalls) to this project or to all projects. `/update-skill <topic>` refreshes one with current docs; `/list-skills` shows what you have. A plugin of commands and agents, not hooks. | web search and fetch |
| `memory-recall` | When a tool call fails, matches the error against your memory notes and skills and points Claude at the one that fits. When a request you type clearly matches a note's name and description, points at up to 3 notes before Claude acts (about 140 tokens at most; nothing on weak matches). A note that names files which are gone is marked as possibly out of date. When you repeat a correction a note already covers, Claude is told the note didn't hold and to propose something that will (a test, a lint rule, a hook, a deny rule). Optional `history`: keeps what old sessions said after Claude Code deletes them, and gives Claude and its agents a `recall` tool over sessions, notes and commits. `/memory-audit` (`all` for every project) reports broken `[[links]]`, index lines without notes, notes missing from the index, likely duplicates, paths that no longer exist and, after 30 days of counting, notes nothing ever used, and changes nothing. How to run memory well: [docs/memory.md](docs/memory.md). Notes from this project and your home folder's general ones match as before; another project's note needs a specific error code (`0xC0000142`, `LNK1117`) or twice the evidence. | Claude Code auto-memory, `~/.claude/skills` |
| `auto-claudeception` | After a long debugging turn or a "turns out" discovery, suggests `/claudeception` to save what was learned as a skill. Never runs it by itself. | a `/claudeception` skill |

## Developing

Each mod is a folder: `.claude-plugin/plugin.json`, `hooks/hooks.json`, a hooks module, and tests.

```
claude --plugin-dir claude/mods/<mod>     # load one mod from this checkout
claude plugin validate claude/mods/<mod>
claude plugin test claude/mods/<mod>
claude plugin eval claude/mods/<mod> --no-publish   # its evals/ cases, with and without the mod
```

`claude/cloud` is built from `skills/`, `antigravity/plugins/ystack-guards/scripts` and `claude/tools/cloud`, where `triggers.mjs` says which wording points at which skill. `test-guard`'s decisions come from the mod's own files. After changing a skill or a guard it carries, run `node claude/tools/build-cloud.mjs`; `tests/cloud-plugin.test.ts` fails while they differ.

Claude Code writes the mod's type definitions to `.claude-plugin/types/` when it loads the mod (ignored by git); after that, `bunx tsc -p claude/mods/<mod> --noEmit --allowImportingTsExtensions` type-checks it.
