# ystack-guards for Hermes, OpenClaw and Grok Build

Two guards, run before each shell command. One folder is a plugin for all three agents. It needs Node 18 or later on `PATH`, and nothing else.

| Agent | Install |
|---|---|
| Hermes | `hermes plugins install ychampion/ystack/shared/plugins/ystack-guards --enable` |
| OpenClaw | `openclaw plugins install ~/ystack/shared/plugins/ystack-guards`, from a clone of this repo in `~/ystack`. Restart the Gateway if it was running. |
| Grok Build | `grok plugin install 'ychampion/ystack#shared/plugins/ystack-guards' --trust` |

| Guard | What it does |
|---|---|
| push-guard | Stops a `git push` whose outgoing commits add something that looks like a key (AWS, GitHub, Anthropic, OpenAI, Slack, Stripe, Google, private key blocks, `.env` files), making a GitHub repo public, and a force-push to `main` or `master`. The message names the file, line and kind of key, never the key. |
| package-bouncer | Looks each package up on its registry before `npm`/`npx`/`bun`/`bunx`/`pnpm`/`yarn` and `pip`/`uv`/`uvx`/`pipx` install it. Stops packages and versions that don't exist, packages npm pulled for malware, known malware, and versions with a vulnerability that a newer version fixes. A package under 14 days old, or one whose name looks like a misspelling of a popular one, waits for your yes. |

The question comes as the agent's own approval. In a run with nobody there, the install doesn't happen. With `--yolo` in
Hermes or Grok Build you have said yes to everything, and it does.

A stopped command shows as failed, with the reason, and the agent reads the same text. A guard that crashes, runs out of
time or can't reach a registry lets the command through. The guards catch honest mistakes and are no security boundary:
a git alias or an escaped word can hide a push, and a command run some other way, such as by an MCP server, doesn't
pass through them.

| Agent | Show | Update | Take out |
|---|---|---|---|
| Hermes | `hermes plugins list` | `hermes plugins update ystack-guards` | `hermes plugins remove ystack-guards` |
| OpenClaw | `openclaw plugins inspect ystack-guards` | pull the clone, then the install line with `--force` | `openclaw plugins uninstall ystack-guards` |
| Grok Build | `grok plugin list` | `grok plugin update ystack-guards` | `grok plugin uninstall ystack-guards` |

ystack's skills for the three come with `~/ystack/setup`.

## Editing

`scripts/ask.mjs` is edited here. The other files in `scripts/` are copies: the guards are edited and tested in
`antigravity/plugins/ystack-guards/scripts`, and `tests/more-agents-guards.test.ts` fails if they differ. Its header has
the copy command. Hermes reads `plugin.yaml` and `__init__.py`, OpenClaw `package.json`, `openclaw.plugin.json` and
`index.js`, Grok Build `.grok-plugin/plugin.json` and `hooks/hooks.json`.
