# Security

## Report a problem

Report it privately: on the repository's [Security tab](https://github.com/ychampion/ystack/security), press **Report a vulnerability**. If the button isn't there, open an [issue](https://github.com/ychampion/ystack/issues/new/choose) that only says you have a security report, with no details, and we'll set up a private place for it.

Please include the mod, guard or skill and its version, the agent and its version, and the steps that show the problem. Use made-up keys in examples.

You'll get an answer in that report. Fixes land in `main`, which is where installs update from, with a line in the [changelog](CHANGELOG.md).

## What counts

- A mod, guard, skill or `setup` that runs, sends, deletes or overwrites something it shouldn't.
- A key or private text that ends up in a log, a message or a saved file.
- A way for a repository, a web page or a tool's output to turn a guard off or answer a question meant for you.

A command that a guard reads wrongly is a normal bug unless it does one of the above: the guards catch honest mistakes, and each one's page says what it covers. An ordinary [issue](https://github.com/ychampion/ystack/issues/new/choose) is the fastest way to get it fixed.

## Supported versions

The newest version in `main`. Each plugin has its own version in its `plugin.json`.

What ystack reads, saves and connects to is in [PRIVACY.md](PRIVACY.md).
