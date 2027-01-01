# Add a pack

A folder with a `PACK.md`. Put it where the right people get it:

| Where | Who has it |
| --- | --- |
| `~/.ystack/packs/<name>/` | you, in every project |
| `.ystack/packs/<name>/` in a repo | everyone who works there; it shows as "from this repo" |
| `skills/packs/packs/<name>/` in ystack | everyone who has ystack |

## PACK.md

```markdown
---
name: ci
problem: CI that people wait for
use: pull requests that wait on checks, jobs that repeat work, a growing bill
not: one flaky test, slow app code
also: pipeline, github actions
checked: 2027-01-02
---
```

- `problem`, `use` and `not` are all an agent sees before it opens the pack, so they decide whether it opens the right
  one. Name the moment, not the topic. `not` matters as much as `use`.
- `also`: other words people use for it, so "#packs pipeline" finds it.
- `checked`: the day somebody last opened the links and ran the code. After six months `check` asks for another look.

Below that, the front page: under 6,000 characters, because every opening pays for it. Say which part to open for which
job, and put the parts in their own files. Lead with what a model doesn't already do by itself.

## What belongs in it

- **Work that was done:** numbers before and after, and what turned out not to help.
- **Code that runs,** small enough to read, with no dependency it can do without.
- **Pictures and clips** when the thing is visual. An agent can't watch a clip, so give it a still or a few frames too.
  Big files stay out of the folder: in ystack they live in `ops/packs/` with their sums in `media.json`.
- **Links** to the best work of others, each with a line on what it is good for and where it is weak.

General advice doesn't belong: models know it already.

## SOURCES.md

One row per file and link: what it is, where it came from, its licence, the day you checked. `` `examples/` `` covers
the whole folder. No licence on the original means nobody may copy it: link to it and write your own words. The same goes
for a licence that forbids selling or shipping copies. Leave out real people's photos without a clear licence, and other
companies' brands and product screens.

## Check it

```bash
node scripts/packs.mjs check ~/.ystack/packs/<name>
```

Then use it for the problem it is about, once without it and once with it. If nothing got better, it isn't worth
opening.
