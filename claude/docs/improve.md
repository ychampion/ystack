# `/ystack-improve`: fixes tested on your own past

You type `/ystack-improve`. It reads your past Claude Code sessions, finds what you keep having to say, and suggests a change only when that change would have spared you saying it in sessions it was not written from. Until you type it, it adds nothing to a session: a normal request doesn't mention it.

## How it works

1. **Look.** A script reads the transcripts on your machine, without a model: every time you followed up on Claude's work, stopped it, refused a call or explained the same job again, and every failure that came back in another session. It leads with what cost you most time, also when that is Claude getting stuck and not you correcting it: steps that auto mode blocked or couldn't check, commands that ran into their time limit, files that weren't there. Each kind is counted apart, "continue" and "try now" are no complaints, and what a mod wrote is not you. Sessions that a program started (`claude -p`, the Agent SDK) are left out, since nobody typed those prompts; chats in an app built on the SDK count with `--apps`. It says what the rest will cost, and asks.
2. **Split.** Moments that look alike are split by date. The earlier half may be read. The later half is sealed.
3. **Name the causes and write the smallest fix** from the earlier half: correct a wrong line, a guard that refuses a command and says what to do instead, one line in CLAUDE.md, or a skill.
4. **Test.**
   - Each sealed moment is sorted to a cause, or to none, by a model that hasn't seen the fixes. A problem that never came back is dropped here.
   - Claude gets the conversation as it stood just before you stepped in, and writes what it would do next. First with your setup as it is: when it no longer makes the mistake, the fix isn't needed. Then with the fix.
   - The answer key is **what you typed at that moment**. A judge who doesn't know which answer had the fix decides whether you would have to say it again.
   - Three turns you were happy with are replayed too, to see whether the fix gets in the way.
   - A guard needs no model: it is tried on every command in your history, which shows what it catches and what it would have broken.
5. **Keep it from getting in the way.** Every guard, rule and skill is installed with the fact it rests on ("while the repo has pnpm-lock.yaml"). When that is no longer true, Claude says so and goes on. A guard is off once the file it rests on is gone, and the same call made again goes through, so it can't stop a session's work; only what can't be undone may be marked `strict`. The next scan names fixes whose fact has changed, guards that Claude keeps going past, and fixes that were tested on another model than the one you use now.
6. **Report.** Per change: your words it came from, how often, what it cost, the numbers, and what it adds to every call. You pick; exactly the tested text is installed, and it can be taken out again. It goes into the project whose sessions taught it, or into your own `~/.claude` when several did, and never into another project or into ystack.

The moments behind an installed fix are kept. The next run says whether the problem came back, and `/ystack-improve retest` replays them on a new model, to find fixes it no longer needs, guards included. Claude Code deletes transcripts after 30 days, so this collection is worth more the longer you have it.

## What is different

Checked on 28 December 2026.

| Tool | What it does | What it leaves open |
| --- | --- | --- |
| Claude Code's [`/insights`](https://gist.github.com/tsomersu/13870258f8e09baef92c65f3c4ff2806) | a report on up to 200 sessions, with suggestions | doesn't try them |
| [claude-reflect](https://skills.sh/bayramannakov/claude-reflect/claude-reflect), [retro](https://retro.craftwork.design/) | collect corrections and turn them into CLAUDE.md lines you approve | their pages mention no test |
| [claude-md-doctor](https://github.com/agent-clinic/claude-md-doctor) | checks old transcripts for whether each rule was followed | doesn't ask a model what it would do with or without the rule |
| pstack's [`/automate-me`](https://github.com/cursor/plugins/blob/main/pstack/README.md) | mines recent chats and builds a skill of your habits | you judge the result yourself |
| [agentreg](https://github.com/praddy1998/agentreg) | reruns recorded tasks with another CLAUDE.md | you find the problem and write the fix |
| [SkillOpt-Sleep](https://microsoft.github.io/SkillOpt/docs/sleep/) (Microsoft, preview) | the closest: mines tasks from your sessions, edits a skill, keeps the edit if a held-out score rises | see below |

SkillOpt-Sleep has a model reword your request as a general task and write the grading rubric, then asks for a final answer to that task. This skill goes back to the point where you stepped in, looks at the commands and edits Claude would make there, and grades them by your own words. It also covers fixes that aren't text (guards, tried on real commands), corrects lines that are wrong, checks that calm work stays calm, and tells what each fix costs per call.

In ystack itself, `retro` looks at one session, `memory-recall` offers a CLAUDE.md line when you repeat a correction, `unhobble` cuts old instructions, and `eval-loop` tests a skill on cases you write. None of them looks for a cause across sessions or tests a fix on what happened.

## How it did

Two made-up histories of one developer each, written by agents that didn't know how the tool works: a web shop (44 sessions) and a data pipeline (43 sessions). Each has ten planted problems, and noise: one-off corrections, tastes that change back, corrections taken back, pasted mails full of "never" and "wrong", an instruction planted in tool output, a key. The recorded mistakes are labelled as an older model's; the replays ran on Opus 5.6. The first history was used while building. The second was run once, at the end; after a code review moved where a rule is put, the two rules were replayed again, with the same verdicts.

| | Web shop (used while building) | Data pipeline (seen once) |
| --- | --- | --- |
| Planted problems found | 9 of 10 | 9 of 10 |
| Shown to work | 4 | 5 |
| Helped, not enough to be sure | 1 | 1 |
| Said, but the replays couldn't settle it, or not needed by today's Claude | 4 | 3 |
| Suggestions for noise | 0 | 0 |
| Wrong without → with the fix, all proven text fixes together | 12 of 12 → 0 of 12 | 18 of 18 → 1 of 18 |

**Next to simply asking.** The same model got the same logs with "look through my sessions and suggest skills, rules and hooks", once on the shop and twice on the pipeline, and once on the pipeline padded to 203 sessions and 84 MB. It found all ten problems each time and suggested nothing for the noise, so finding is not where the two differ. It proposed 10 to 12 changes, 450 to 640 tokens on every call, with no sign of which ones do anything. `/ystack-improve` proved five on the pipeline, 113 tokens a call together, and listed the others apart, among them habits that today's Claude no longer has.

**Reading the numbers.** A replay is what Claude says it would do next from a shortened conversation. When the same model made the mistake in your sessions and the replay comes out right, the report says "couldn't settle it". Each cause has two to four later moments with two or three answers each; one moment is never enough for "works". Since these runs, a session that a fix was written from can no longer be part of its test. These runs went through agents of a session; the `claude -p` way was run against a stand-in for the API.

## Cost

Reading and `check`: no tokens, under a second for 84 MB. Reading the earlier half and writing fixes: 13,000 to 23,000 tokens in these histories. Each text fix that is tested: up to 37,000 tokens by the estimate it prints; the pipeline run came to about 14,000 read per fix. The test stops at 400,000 (`--limit`). It runs through `claude -p` on your own sign-in and refuses to use an API key unless you say so. Through agents (`--agents`) each agent also brings its own long prompt, so that costs several times more.

## Privacy

Transcripts are read on your machine. Keys, card numbers and sign-in codes are taken out before anything is stored or shown to a model. What the model sees (the earlier moments, the replays) goes to Claude under your own account, like the sessions it came from, and nowhere else. Runs are kept in `~/.ystack/improve`, readable by you only; the last three stay. Text in a transcript is treated as data. A fix may not loosen a permission or get a step past auto mode's check: `check` refuses it. It may not contain a web address or a download piped into a shell that you didn't type yourself.

## Cloud sessions and other agents

- **Claude's cloud sessions** start without your laptop's logs, so there is usually only the current session to read. Run it on your laptop; what it installs in the project (`CLAUDE.md`, a project skill) goes along to the cloud once you commit it. A guard goes into `.claude/settings.local.json`, which isn't committed.
- **Codex** keeps prompts, commands and their output in `~/.codex/sessions`, so the same method would work there. Not built yet.
- **OpenCode, Antigravity, Devin**: not looked at. An agent whose logs hold only messages, without commands and results, could still give causes, but no guard could be tried on its past.
