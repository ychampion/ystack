# Notice

This folder is a copy of the `statechart` skill from pstack by Lauren Tan, taken from https://github.com/cursor/plugins, path `harness/pstack/claude-code/skills/statechart/` (the Claude Code tree generated from `pstack/skills/statechart`), upstream commit `b7b93c36be9bcc36a74db438e0fd385d660bc559` (2026-11-26), copyright (c) 2026 Lauren Tan, MIT licence (see `LICENSE`, copied from `harness/pstack/claude-code/LICENSE`).

Changes from upstream: none. The files are as upstream has them, test corpus included.

Running it: the first run installs TLC and Java with [mise](https://mise.jdx.dev). Without mise, set `TLA2TOOLS` to the path of `tla2tools.jar` (upstream pins v1.7.4, sha256 `936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88`) and `JAVA` to a Java 11 or later binary.
