# Privacy

ystack runs on your computer, inside the agent you already use. It has no server, no account, no analytics and no telemetry, and the maintainer receives nothing from your installs.

_In effect from January 2, 2027. Changes are in this file's [history](https://github.com/ychampion/ystack/commits/main/PRIVACY.md)._

## What it reads

Mods and guards see what your agent is doing: the command about to run, an edit, a message you typed, a tool's output. They use it to do their one job. Some also read files on your machine when that is the job: `push-guard` reads the commits about to be pushed, `ystack-stats` and `/ystack-improve` read Claude Code's own logs, `memory-recall` reads your notes, `mcp-directory` reads a project's manifests, sample env files and recent commit messages, and searches your agents' settings for servers you have connected already.

## What it saves

Everything is saved on your machine, in your project, in `~/.claude`, in `~/.ystack` or in your temp folder. Examples: a shortened log's full text, handoff notes, decisions waiting for you, a digest, settings. ystack sends none of it anywhere. When your agent reads one of these files, its text goes to the model you use, like everything else the agent reads. Delete the files whenever you like; removing a plugin through Claude Code also removes the data Claude Code keeps for it.

`vault` keeps the keys you give it in your system's keychain where there is one, or in a file only you can read.

## What it connects to

| What | Connects to | Sends |
| --- | --- | --- |
| `package-bouncer` and the same guard in the other agents | The package registry you install from (npm, PyPI, crates.io, the Go proxy, RubyGems, Packagist), pypistats.org and [OSV](https://osv.dev) | Package names and versions |
| `ystack-setup` and `setup`, when they update ystack | GitHub, through `git` and your agent's own plugin commands | An ordinary download |
| The `launch-security` skill's email check | The DNS your computer uses, or Cloudflare's DNS where it has none | The domain names being checked |
| `push-guard`, `weekly-digest`, `review-panel` and skills that work with GitHub | GitHub, through your own `git` and `gh` | The request you or your agent made |
| Mods that ask a model (`loop-breaker`, `keep-going`, `fresh-look`, `model-router`, `owner-view`, `user-voice` and others) | The model provider your agent already uses, on your account | The text the question is about |
| A review by another provider (`land`, `cross-audit`), off until you choose one | The provider you chose, with your own login | The diff and the changed files, with known key formats masked and key files left out |
| `mcp-directory`: its `check` command, and the page it writes when you open it | The official MCP registry and npm; Google Fonts for the page | The names of the servers in its own list; nothing for the page |
| `packs`: its `media` command, and the example pages when you open them | GitHub, once, when the pictures aren't on your computer; Google Fonts for the pages | An ordinary download |
| Skills that fetch pictures, sound or documentation, or make media | The site or service the skill names, when you ask for that work | The search or the request |

Registries, GitHub and model providers handle what they receive under their own privacy policies.

## Your choices

Each plugin installs and uninstalls on its own, and its page lists its settings. `claude plugin validate <folder>` lists every host and system call a mod can use before you install it.

Questions: open an [issue](https://github.com/ychampion/ystack/issues/new/choose). Anything private: see [SECURITY.md](SECURITY.md). ystack isn't made for children and doesn't knowingly handle their data.
