# ystack-guards (OpenCode plugin)

Two guards for OpenCode, run before every shell command. Plain JavaScript, no dependencies.

```sh
opencode plugin add 'github:ychampion/ystack#main::path:opencode/plugins/ystack-guards'
```

| Guard | What it does |
|---|---|
| push-guard | Stops a `git push` whose outgoing commits add something that looks like a key (AWS, GitHub, Anthropic, OpenAI, Slack, Stripe, Google, private key blocks, `.env` files), making a GitHub repo public, and a force-push to `main` or `master`. The message names the file, line and kind of key, never the key. |
| package-bouncer | Looks each package up on its registry before `npm`/`npx`/`bun`/`bunx`/`pnpm`/`yarn` and `pip`/`uv`/`uvx`/`pipx` install it. Stops packages and versions that don't exist, packages npm pulled for malware, known malware, and versions with a vulnerability that a newer version fixes (OSV, or the registry itself when OSV is out of reach). A package under 14 days old, or one whose name looks like a misspelling of a popular one, is held until you say yes; you then run that install yourself. |

A stopped command shows as failed, with the reason, and the agent reads the same text. A guard that crashes,
runs out of time or can't reach a registry lets the command through. The guards catch honest mistakes and are
no security boundary: a git alias or an escaped word can hide a push, and a command run by another plugin or an
MCP server doesn't pass through them.

`opencode plugin list` shows it, `opencode plugin remove` takes it out. OpenCode updates it when you open OpenCode;
`opencode plugin update` does it now.

## Editing

The files in `scripts/` are copies of `antigravity/plugins/ystack-guards/scripts`, where they are edited and
tested. `tests/opencode-guards-drift.test.ts` fails if they differ, and its header has the copy command.
`node --test opencode/plugins/ystack-guards/index.test.mjs` covers what is OpenCode's own.
