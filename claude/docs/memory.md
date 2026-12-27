# Running a memory system with Claude Code

Claude Code has file-based memory built in. ystack adds two things on top: recall (pointing Claude at the right note when it matters) and an audit (finding what has rotted). This page covers how to keep a memory folder useful.

## How the built-in memory works

Each project gets a folder: `~/.claude/projects/<project>/memory/`. The `<project>` part is the project's path with every character that isn't a letter or digit turned into `-`. In that folder:

- **One fact per file.** Each note is a `.md` file with frontmatter:

  ```markdown
  ---
  name: release-checklist
  description: Before tagging a release, run the changelog script and bump every plugin version
  metadata:
    type: project
  ---

  Tag only from main. The changelog script reads commit titles, so squash-merge PRs.
  **Why:** two releases went out with stale versions.
  **How to apply:** run it before `git tag`, never after. See [[plugin-versions]].
  ```

- **`MEMORY.md` is the index.** One line per note, `- [Title](file.md) — hook`. It is loaded into every session, so Claude always sees what notes exist. The notes themselves are read on demand.

## What is worth saving

| Type | Save | Why it earns a place |
| --- | --- | --- |
| `user` | Who you are, what you know, how you like answers | Changes how every answer is pitched |
| `feedback` | A correction you gave, or an approach you confirmed, **with the reason** | Without the reason, the rule gets applied in the wrong places or dropped |
| `project` | Goals, constraints and decisions that the code and git history don't show; dates as absolute dates | "Next week" means nothing a month later |
| `reference` | Where things live: a dashboard URL, a ticket, a runbook | A pointer stays true longer than a copy |

Don't save what the repo already records (code structure, past fixes, commit history, CLAUDE.md), what only mattered to one conversation, or a pasted copy of tool output. If you're asked to remember one of those, save the non-obvious part instead.

A good note is short, has one fact, and has a description that says what the note is about in the words you would use when you need it. Recall matches on the name and description, so a vague description ("misc notes on builds") is never found.

### Facts, not laws

A note Claude writes for itself after a mistake should say what happened: the date, what went wrong, the cause, what fixed it. "Always ask before editing the config" is obeyed by every later session, long after its reason is gone, and a pile of such lines makes an agent slow and timid. "2026-12-01: changing `limits.json` broke the tests, because the fixture is generated from it; `make fixture` fixed it" lets the next session judge. The [`fresh-look`](../mods/fresh-look) mod holds Claude to this. Rules you gave stay rules: keep your words in the note.

## Linking

Write `[[name]]` in a note's body to point at another note by its `name`. Links let one note stay small: a fix note links to the decision it relies on instead of repeating it. A link to a note that doesn't exist yet is fine. It marks something worth writing later, and `/memory-audit` lists those links so you can write the note or drop the link.

## Keeping the index lean

`MEMORY.md` rides along on every turn, so every line in it costs tokens in every session:

- One line per note, under ~150 characters. The hook says when to read the note, not what it says.
- Update a note instead of adding a second one on the same fact. Delete notes that turned out wrong.
- When the folder grows past a few hundred notes, merge near-duplicates (the audit finds them) before adding more.

## Recall: errors and task starts

The `memory-recall` mod points Claude at notes at the two moments they are most often forgotten:

- **When a tool call fails.** The error text is matched against note names, descriptions and bodies, and against skill descriptions. On a strong match, at most 2 pointers are added beside the error. Specific codes (`0xC0000142`, `LNK1117`, `TS2322`) match on their own. Ordinary words need several rare ones.
- **When you type a request.** The first 1000 characters of the request are matched against note names and descriptions only (bodies hold the details of a fix, and they share ordinary words with almost any request). A note matches when the words it shares with the request are rare enough across all your notes. Two words that each appear in only one or two notes out of several hundred are enough. Words in more than 8% of notes never count. On a match, at most 3 pointers (name, one-line description, path) are added, capped at about 560 characters (~140 tokens). On anything weaker, nothing is added. Requests from notifications, peers and slash commands are skipped.

Both moments share one rule: each note is pointed at no more than once per session. Notes from other projects need more evidence than the current project's and the home folder's, because shared developer words pulled in unrelated projects' notes far more often than they helped.

Tested on a store of about 500 notes with 17 ordinary requests: recall fired on 6, each time on a note about the request's subject, with pointers of 280 to 330 characters. The other 11 added nothing.

Turn task-start recall off with the plugin option `recallOnPrompt: false`.

### Notes age, so they are checked

Before a note is pointed at, the paths it names are looked up. If some are gone, the pointer says so (`[may be out of date: ~/tools/pkg.sh is gone]`), and Claude checks before relying on it. Paths that belong to another kind of machine (a `C:\` path on Linux) are left alone.

### A correction you had to repeat

When you say something like "I already told you to use bun, not npm" and a note in this project already says it, the note didn't hold. Writing it down again won't change that. Claude is told so, fixes the problem, and ends by proposing something that holds without being read: a test, a lint rule, a hook or a deny rule. Whether a note already says it is one short question to the session's own model, over the names and descriptions of this project's feedback notes, and only when your message sounds like a repeated correction.

That is the direction worth moving a memory folder in. A note is the cheapest way to keep a fact and the weakest way to enforce a rule. Facts stay notes; rules that matter end up in code.

## Old sessions: the layer under the notes

A note holds the few lines someone thought to save. Why a feature works the way it does, what was tried and dropped, which fix ended a bug: most of that is only in the sessions, and Claude Code deletes a session's transcript after 30 days (`cleanupPeriodDays`). A month of customer fixes later, nobody knows how the feature came to be.

`memory-recall`'s `history` option (off by default, `/ystack on remember-sessions`) keeps that text and makes it searchable:

- **What is kept.** What you typed, what Claude reported or explained along the way, compaction summaries, what subagents (a workflow's too) were asked and answered, and the commits `code-threads` linked to a session. Tool calls and their output are not, so 10 GB of transcripts became 28 MB. Known key formats, passwords in URLs and values after names like `SECRET_KEY=` are taken out; the vault mod's `/residue` checks the folder too. It lives in `~/.claude/recall/`, plain JSON lines, only ever added to, and stays on your machine. Delete the folder to forget everything.
- **How it is found.** Claude gets a `recall` tool and one line saying when to use it; every subagent gets the same line in its brief. The agent picks the words, sees up to eight dated finds, opens one to read what was said around it, or searches again in other words. It matches words and not meaning, which is why it accepts several phrasings at once. `/recall <words>` does the same for you.
- **Old is not the same as wrong.** Finds come newest first with their date. One whose files are gone says so, and a commit says in how many later commits its files changed. Claude is told to check what it acts on in the code.
- **What is still in use doesn't expire.** With `history` on, `expireDays` leaves a note alone when its subject came up on two or more days in that time, even if nobody opened the note.

Measured on 23 questions about work three to seven weeks old, written by an agent that didn't know how the search works, none with a note that answers it (every session they came from was in the store): with the notes, the code and file search, Claude answered 9 fully; with `recall` 20, for 30% less money, a third of the steps and half the time. One run each, graded blind.

It costs about 150 tokens per session and per agent, and 700 to 1,500 per search. There are no model calls. The first run reads every transcript once in the background (about a minute for 10 GB), later ones only what is new, at most once an hour.

## Auditing

`/memory-audit` reports on this project's memory folder; `/memory-audit all` covers every project's. It lists:

- `[[links]]` that name no note
- index lines pointing at files that don't exist
- note files the index doesn't list
- likely duplicates: the same name, or descriptions at least 60% alike
- absolute paths named in notes that no longer exist on this machine (placeholders like `<name>` are skipped)
- notes that were neither recalled nor opened since counting began, once that is 30 days or more: the first place to look when the folder is too big

It only reports. Nothing is edited or deleted. Fix what it finds by hand, or ask Claude to fix the items you choose.

### Letting old notes go

Two options, both off by default. Neither calls a model or adds anything to Claude's context by itself.

- `memory-recall`'s `expireDays` moves a note nobody used for that many days to `memory/.archive/` and takes its line out of `MEMORY.md`. Only days on which Claude ran in the project count, so a holiday empties nothing. Reading, editing or recalling a note is a use, and so is using a note that links to it. What you said, and facts about accounts, deploys and safety, get three times as long; `pinned: true` in the frontmatter or `/memory-archive keep <name>` holds a note for good. The first run only lists what would go. Archived notes are still recalled, and `/memory-archive restore <name>` puts the note and its index line back exactly.
- `weekly-digest`'s `memoryDiff` lists, once a week, up to five notes opened so often that they belong in `CLAUDE.md` (with the exact line) and up to five nobody uses. `/digest memory` shows them, and each waits for your yes.

Replayed over 60 days on a store of 559 notes: with 14 days, 24 notes went and 6 were used again later, 5 of them found by recall in the archive. With 21 days, 8 went and none was missed. Counting calendar days instead would have emptied most of the store.

A monthly audit is enough for most folders. Run one sooner after moving or renaming a project, since stale paths pile up then.
