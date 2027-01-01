# ystack-guards (Codex plugin)

Three guards for the Codex CLI and app, ported from ystack's Claude Code mods. They run as Codex hooks: plain
Node scripts (Node 18 or later, no dependencies), so they act on every matching command whether or not the
model remembers a rule.

```sh
codex plugin marketplace add ychampion/ystack
codex plugin add ystack-guards@ystack
```

Start Codex. It shows the new hooks and asks you to review them; they run once you trust them. Codex asks
again when an update changes the plugin's files.

| Guard | Hook | What it does |
|---|---|---|
| push-guard | before a shell command | Stops a `git push` whose outgoing commits add something that looks like a key (AWS, GitHub, Anthropic, OpenAI, Slack, Stripe, Google, private key blocks, `.env` files), making a GitHub repo public, and a force-push to `main` or `master`. The message names the file, line and kind of key, never the key. |
| package-bouncer | before a shell command | Looks each package up on its registry before `npm`/`npx`/`bun`/`bunx`/`pnpm`/`yarn` and `pip`/`uv`/`uvx`/`pipx` install it. Stops packages and versions that don't exist, packages npm pulled for malware, known malware, and versions with a vulnerability that a newer version fixes (OSV, or the registry itself when OSV is out of reach). A package under 14 days old, or one whose name looks like a misspelling of a popular one, is held until you say yes; you then run that install yourself. |
| verify | after patches and commands, and when Codex stops | If Codex edited code and ran no test, build or check after its last edit, it is sent back once to run one and report what it showed. Once per session at most. |

A guard that crashes, runs out of time or can't reach a registry lets the command through and says so on
stderr. The guards catch honest mistakes and are no security boundary against an agent or repo that is trying
to get past them: a git alias or an escaped word can hide a push. verify sees patches and shell commands;
files changed by an MCP tool or a script don't count.

Remove it with `codex plugin remove ystack-guards@ystack`.

## Editing

The scripts are copies of `antigravity/plugins/ystack-guards/scripts`, where they are edited and tested
(`node --test antigravity/plugins/ystack-guards/scripts/*.test.mjs`; `codex.test.mjs` covers Codex).
`tests/codex-guards-drift.test.ts` fails if the copies differ, and its header has the copy command.
