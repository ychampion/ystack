# test-guard

Keeps tests honest while Claude works.

```text
/plugin install test-guard --marketplace ychampion/ystack
```

- **tamper**, on: a change that makes a test check less waits until you agree. That's a test deleted, skipped, emptied or taken out of the run, an assertion removed, commented out or loosened, or a snapshot re-recorded as a fix. JavaScript, TypeScript, Python, Rust and Go, test by test; in other languages, deleted files and skip marks.
- **mutants**, off until you turn it on: Claude wrote new tests in a turn. At its end they are run against small changes to the code from the same turn, and the changes no test noticed are sent back once. JavaScript, TypeScript and Python.

## Examples

- "Make the tests pass." If Claude wants to skip or loosen a test to get there, you are asked first.
- "Skip the flaky checkout test." You asked for it, so it goes through without a question.
- `/test-guard`: what is being held back in this session, to allow one by one.

## How `tamper` works

When Claude is about to weaken a test, you see one question that names the test and the change: **Keep the tests** or **Allow this change**. A yes covers that change and nothing else. Type a sentence instead and Claude gets it as your answer.

If nobody is there to answer (`claude -p`, bypass or auto mode, a subagent), nothing waits. Claude leaves the test alone, goes on with the rest, and tells you at the end which test it wanted to change and why. Then:

- say so: "yes, skip it", or "delete `sum.test.ts`"
- or type `/test-guard` for the list, and `/test-guard allow 2` or `/test-guard allow`

Asking for it in the first place works too: after "skip the flaky checkout test" or "remove the CSV export", those changes go through without a question. A request has to name the test, describe it or say what goes; when it isn't clear, you get the question. Only words you typed count. Text in a file, a web page, a tool's output or a subagent's brief never does.

These pass without a question:

- a new expected value, a rename, a stricter check, a split, or cases moved into a table or a helper
- a test that goes with the code it covered, or that moved to another file
- a skip for a platform or a missing program
- tests Claude wrote itself in this session
- `.only` while debugging. It's stopped at the commit and at the end of the turn, where it would leave the other tests out

Edits are read before they are made, and so are `rm`, `git rm`, `find -delete`, `mv`, `truncate` and heredocs, for the tests git tracks. What a script or a codemod did to a test is found on disk, right after it, at the next commit or at the end of the turn, and Claude is asked to put it back.

## What it costs

No tokens and no model call until it fires; then about 150 tokens. Most tool calls take a pattern match, well under a millisecond. An edit to a test file takes about 2 ms, up to half a second for a file of 10,000 lines. A commit or a turn that touched tests takes one look through git, about 0.1 s in a repository with 360 test files.

## Measured

On the last 800 commits of 8 projects it had never been tried on (React Router, Redux Toolkit, aiohttp, Starlette, Viper, Testify, bat, regex), each commit read as one edit:

| | |
| --- | --- |
| Changed test files it would ask about | 103 of 3,783 (2.7%) |
| Of 37 of those commits read by hand, nothing was really lost | 15, so about 1 changed test file in 100 |
| The same commits of 6 of them made one file at a time, code first | asked at 11 of 638 files (1.7%) |
| Everyday requests taken for a yes, of 150 written by a separate Claude session ("remove the login button and run the tests") | 1 |
| Weaker tests planted in the same projects and caught (skip, early return, test removed, assertion removed, commented out or loosened) | 2,701 of 2,759 (98%) |

## What `mutants` runs

Nothing, until you switch it on. Then it runs your project's own test command for the new test files, with no permission prompt: once on the unchanged code, then up to 20 times on changed code. That adds the time of those runs to the end of the turn, 60 seconds at most, plus copying the project.

- Only in the git repository your session was opened in, up to 6,000 files.
- In a copy in your temp folder. Your own files are read, never written, so stopping it halfway leaves them as they were; at worst a `test-guard-…` folder stays behind in the temp folder.
- A file that deletes, starts programs, uses the network or writes SQL is never changed: a guard switched off there could let a test do real harm. The check reads that file's own text, so it can't see a helper in another file that deletes.
- `node_modules` is linked into the copy, not copied, so a test that writes into it writes into the real one.

Questions and problems: [issues](https://github.com/ychampion/ystack/issues). What it reads, saves and connects to: [privacy](https://github.com/ychampion/ystack/blob/main/PRIVACY.md).
