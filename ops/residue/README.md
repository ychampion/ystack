# residue

Agents write what they read into log files, and those logs keep it in plain text: a key in a `.env` that Claude opened is in the transcript for weeks. `residue` finds such secrets in the logs of Claude Code, Codex and Gemini / Antigravity on this machine.

```
node ops/residue/residue.mjs            # kind, how often, how old
node ops/residue/residue.mjs --summary  # counts by kind only
node ops/residue/residue.mjs --files    # also name the files
node ops/residue/residue.mjs --redact   # dry run: every place it would blank, and a plan number
node ops/residue/residue.mjs --redact <plan>
node ops/residue/residue.mjs --redact --only github-token   # one kind
```

It needs node or bun and nothing else, sends nothing anywhere, and never prints a value: the id beside each secret only tells one from another in that list, and is new each time. Inside Claude Code the `vault` mod has it as `/residue` (setting `residue`).

**Blanking** writes over the secret in place with the same number of bytes, so the file keeps its size and its JSON stays valid. It runs only with the number of a dry run, and only if nothing in the plan changed since. It leaves alone the files of running Claude Code sessions, anything written to in the last hour (a day for the other tools, which keep no list of running sessions), and databases. It can't be undone.

**It doesn't replace changing the key.** Something that was in a log has to be treated as leaked: issue a new one.

It looks for formats that can be recognised for certain (cloud, GitHub, model provider, payment and chat keys, private key blocks, passwords inside URLs). A password with no such form is not found. Keys that look made up (documented examples, `xxxx`, few different characters) are skipped.
