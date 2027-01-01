# Contributing

Issues and pull requests are welcome, under the [code of conduct](CODE_OF_CONDUCT.md): a mod that got in your way, a guard that stopped something it shouldn't, a skill that didn't fire, an agent that ystack doesn't install into yet.

## Report a problem

Open an [issue](https://github.com/ychampion/ystack/issues/new/choose) with the agent and its version (`claude --version`, `codex --version`), the mod or skill, and what you did, expected and got. For a mod, `claude --debug` writes a log that says why it did nothing. Take keys and private paths out before you paste. A security problem goes through [SECURITY.md](SECURITY.md) instead.

## Change something

```bash
git clone https://github.com/ychampion/ystack.git && cd ystack
claude --plugin-dir claude/mods/<mod>     # try one mod from your checkout
./setup --dry-run                         # see what setup would do
```

| You changed | Run |
| --- | --- |
| a mod | `claude plugin validate claude/mods/<mod>` and `claude plugin test claude/mods/<mod>` |
| `setup` | `bash tests/setup.test.sh` (bash 3.2 on macOS and Git Bash on Windows have to work too) |
| the guards for Antigravity, Devin or Codex | `node --test antigravity/plugins/ystack-guards/scripts/*.test.mjs`, then copy the scripts as the drift tests in `tests/` say |
| anything else | `bun test ./tests` |

Pull requests run all of these. Agents working for the maintainer don't open one: they put their own finished work into `main` with the [`land`](skills/land/SKILL.md) skill, which runs the same tests first. A new behaviour ships switched off, with an entry in `claude/extras/`, and says what it costs and how you measured it. Add a line to [CHANGELOG.md](CHANGELOG.md) under Unreleased.

## Add something that can stop an agent

Anything that refuses a call or sends an agent back gets an entry in `tests/stops/list.ts`: the bad case it stops, a near miss it lets through, and the fact it rests on. `tests/stops.test.ts` plays it with every other mod and fails when it ends the rest of the work, or stays after that fact is gone. [What can stop an agent](claude/docs/stops.md) is made from the same list (`bun ops/stops.ts`).

## Add a skill

One folder in `skills/` with a `SKILL.md`. Its `description` says what it does and the words that should trigger it; Codex goes by the name alone, so pick one that says what the skill is for. The [`agent-writing`](skills/agent-writing/SKILL.md) skill has the rest, and [`eval-loop`](skills/eval-loop/SKILL.md) shows how to test that it helps. If you adapt someone's work, keep its licence and credit in the folder.

`launch-security` grows by topic: a page in its `ref/` and a row in the table of its `SKILL.md`, which says when to open it. A test checks that the two match.
