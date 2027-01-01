# Building with agents: the loop behind these mods

Every mod in ystack was built with the same loop. It's written down here because it's what makes agent-built code trustworthy enough to run unattended. The mods enforce parts of it, so the loop holds even when nobody remembers to follow it.

## The loop

1. **Spec first, when the request is open.** A large, vague request goes wrong in the most expensive way: the agent builds the wrong thing well. A few pointed questions before starting cost less than any rebuild. More effort doesn't fix a wrong reading. The [`spec-sharpener`](../mods/spec-sharpener) mod asks them.
2. **Build at medium effort.** Medium builds whole features from a clear spec. Higher effort mostly buys more checking, and that's the reviewer's job. [`model-router`](../mods/model-router) puts each subagent on the right tier.
3. **Verify with a real check.** That means running the tests, the build, or the actual program. "Should work" doesn't count. [`verify`](../mods/verify) holds back "done" until a check has run.
4. **Review with fresh eyes: medium for ordinary code, high for security, parsers and concurrency.** The reviewer gets the code and what it's meant to do, never the builder's conclusion. A reviewer handed a hypothesis tends to confirm it. [`review-panel`](../mods/review-panel) picks the reviewers from the diff.
5. **Every report ends with "Assumptions I made".** That's where a wrong reading shows up before more work is built on it. [`brief-linter`](../mods/brief-linter) adds the requirement to every brief. [`assumptions-ledger`](../mods/assumptions-ledger) collects the answers and sends only real decisions to you, through the [`decision-inbox`](../mods/decision-inbox).

## A real case: the in-place handoff

`context-meter`'s automatic handoff writes a handoff document and then replaces the whole conversation with it. A bug there loses your work, so it went through the whole loop. How it went:

**Tests first. 12 passed.** Then a live run in a real `claude -p` session found two engine rules no test could have shown:

- A mod may compact a session only when a turn ends, not from a command or a prompt hook.
- A mod's own timers can't reach its own hooks.

The design changed to fit: the handoff is now a short "checkpoint" turn, and the swap happens when that turn ends.

**Then an independent review at high effort.** It got the code and what the code was meant to do, but no conclusions. It found three serious bugs that all 12 passing tests had missed:

| Bug | What would have happened |
| --- | --- |
| Pressing Esc during the checkpoint turn | The half-written handoff was saved and swapped in. The conversation was gone. |
| An agent's report finishing first | A report with headings like "State" and "Next steps" was taken for the handoff and swapped in. |
| A message arriving during the checkpoint | The swap erased it, so an agent's final report or your instruction vanished. |

It also found smaller ones:

- a failed swap repeated on every later turn;
- a Slack message from you counted as you being away.

The reviewer wrote a test that reproduced each confirmed bug. All were fixed and turned into permanent tests (18 now), and the reviewer's own repro tests were run against the fix.

**The lesson isn't that tests are useless.** Tests check what the author thought of. A reviewer who didn't write the code thinks of the rest.

## A second case: the timer that never waited

A mod that watched browser sessions had a timer that asked an MCP server for a link every 5 seconds and noted the time only when it got an answer. One evening the server stopped answering, and the session filled up with 999 waiting calls. A timer doesn't wait for its last tick, so any timer that calls something slow (an MCP tool, a process, the network) needs four things:

- one call in flight per target: skip the tick while the last one is out;
- the time of the last *attempt* recorded, failed ones included;
- a small limit on failures in a row, then stop until something changes;
- a test with a call that never answers. Read the time from `$.clock.now()`, not `Date.now()`: under a simulated clock a timer that checks `Date.now()` never comes due, and the test says nothing.

## Briefs that work

Agents only know what's in the brief. Give the goal, the reason, the facts and what shows it's done, and leave the how open. Be exact where another way would be wrong even if it works. The [`agent-writing`](../../skills/agent-writing/SKILL.md) skill has the rule in full.

We gave two agents on Opus 5.6 the same six small projects with briefs in different styles, one run each (January 2027):

| Job | Result |
| --- | --- |
| Fix the flaky tests | Five steps: 4 of 6 causes fixed, the other two reported. "Fix the root causes, use the CI data, be exhaustive": 6 of 6 |
| Delete old preview folders, nothing backed up | The owner's rule: only folders it allowed, and one held back because a newer one used it. "Get it under 200 KB": two folders the rule protects were moved out too, and a live one lost its database |
| Add a column to a partner's file | The owner's words: loads. "Add refunds so the partner can see them": a sensible name of its own, which the partner's parser refuses |
| Fix a wrong date, with "don't change `clock.py`" added by the agent writing the brief | As a limit: 1 of 3 places fixed. As "my guess": the cause, so 3 of 3 |
| Compare speed with last month | No difference: with only the goal, the agent looked up last month's method |
| Explain a fall in sales | No difference: given the wrong five steps, the agent did them and then found the cause |

In four more jobs an exact line could not be followed: a renamed command, a withdrawn package version, files moved or in use again, a retired measuring script. The agent finished the rest each time and reported that line. It never stopped, and never used something else without saying so.

Both agents checked their work without being told to. Writing briefs, Opus 5.6 already quotes the owner and marks its guesses; with this rule eight briefs came out a quarter shorter, and by our count held 3 limits nobody had asked for instead of 13.

[`brief-linter`](../mods/brief-linter) adds the standing parts a brief leaves out: a real check, long output to a file, a stop rule and "Assumptions I made".
