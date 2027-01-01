# package-bouncer

Checks the package installs Claude runs (npm, bun, pnpm, yarn, pip, uv, cargo, go, gem, composer) against the public registries and the OSV advisory database. It stops made-up names, brand-new packages, look-alike names, known malware and versions with a security hole that a newer version fixes. A hole with no fix yet is a note to Claude. When OSV can't be reached, it asks PyPI and npm instead. A package name the shell would expand (`$VAR`, `$(...)`, backticks, globs) is refused until it is written out literally.

Scope: it catches honest mistakes, not deliberate evasion. Installs hidden behind `eval`, `xargs`, `source`/`.`, a script file or a renamed binary are not seen.

## Install

```
/plugin install package-bouncer --marketplace ychampion/ystack
```

## Examples

- "Add a library that parses cron strings." A name that is not on npm is stopped before the install runs, and Claude looks for a real one.
- "Install the newest version of that package." A version published three days ago is stopped; `/allow-package npm:NAME` lets it through.
- "Install what is in requirements.txt." Versions with a known security hole are named, with the version that fixes each.

Questions and problems: [issues](https://github.com/ychampion/ystack/issues). What it reads, saves and connects to: [privacy](https://github.com/ychampion/ystack/blob/main/PRIVACY.md).
