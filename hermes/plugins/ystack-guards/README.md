# ystack-guards (Hermes plugin)

Two guards for Hermes, run before each `terminal` command. No dependencies.

```sh
hermes plugins install ychampion/ystack/hermes/plugins/ystack-guards --enable
```

It needs Node 18 or later on `PATH`.

| Guard | What it does |
|---|---|
| push-guard | Stops a `git push` whose outgoing commits add something that looks like a key (AWS, GitHub, Anthropic, OpenAI, Slack, Stripe, Google, private key blocks, `.env` files), making a GitHub repo public, and a force-push to `main` or `master`. The message names the file, line and kind of key, never the key. |
| package-bouncer | Looks each package up on its registry before `npm`/`npx`/`bun`/`bunx`/`pnpm`/`yarn` and `pip`/`uv`/`uvx`/`pipx` install it. Stops packages and versions that don't exist, packages npm pulled for malware, known malware, and versions with a vulnerability that a newer version fixes. A package under 14 days old, or one whose name looks like a misspelling of a popular one, waits for your yes. |

Hermes asks you, with its own approval. In a run with nobody there, the install doesn't happen; with `--yolo` you have said yes to everything, and it does.

A stopped command shows as failed, with the reason, and the agent reads the same text. A guard that crashes, runs out of
time or can't reach a registry lets the command through. The guards catch honest mistakes and are no security boundary:
a git alias or an escaped word can hide a push, and a command run some other way, such as by an MCP server, doesn't
pass through them.

`hermes plugins list` shows it, `hermes plugins update ystack-guards` gets the newest, `hermes plugins remove ystack-guards` takes it out.

ystack's skills for Hermes come with `~/ystack/setup`.

## Editing

The files in `scripts/` are copies: the guards are edited and tested in `antigravity/plugins/ystack-guards/scripts`, and
`ask.mjs` in `openclaw/plugins/ystack-guards/scripts`. `tests/more-agents-guards.test.ts` fails if they differ, and its
header has the copy commands. `hermes plugins validate hermes/plugins/ystack-guards --require-sdk` checks the Python side.
