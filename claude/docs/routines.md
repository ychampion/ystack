# Routines: work that keeps happening while you build

A routine is a prompt an agent runs on a schedule: it has one number to move, a finish line, and a reason to stop.

**For you if** people use your product and tell you what is wrong with it, or a team ships every week and the same upkeep keeps coming back.

**Skip it if** the project is quiet: nobody uses it yet, or you run ten repositories and most are asleep. Every run costs usage whether anyone is waiting or not. Do the job once when it hurts.

Nothing here is on until you turn it on, and a project without routines pays nothing for them.

## Start with a way to check

A routine is only as good as the check behind it. Ask your agent:

> Write a verify skill for this project, and show me that it finds a planted mistake.

It starts your app, writes down how to try to break it, and tests that page on a copy with a mistake planted in it. You see what it found, whether it raised a false alarm, and what a run took.

## Pick the one that hurts

| What hurts | Ask for | The number it moves |
| --- | --- | --- |
| Bug reports wait for days | "turn on the feedback routine" | Reports over 2 days old without a fix or an answer |
| Users find the crashes first | "turn on the routine that tries to break the app" | Crashes found per run, until three runs find none |
| Tests fail for no reason | "turn on a routine for flaky tests" | Tests that pass and fail on the same commit |
| Everybody waits for CI | "turn on a routine for CI time" | Minutes from push to result |
| Old feature switches pile up | "turn on a routine for shipped experiments" | Switches decided over 30 days ago |
| The docs are wrong | "turn on a routine for the docs" | Commands in the docs that fail |
| The app loads slowly | "turn on a routine for bundle size" | Kilobytes shipped |
| Dead code, old packages | "turn on a routine for dead code" or "for dependencies" | Findings left |

Start with one. The [`chores`](../../skills/chores/SKILL.md) skill measures your number today, runs the routine once by hand, and shows you what that run did and took. Then you decide whether it gets a schedule.

## What to expect

- `docs/routines.md` in your project lists each routine, whether it is on, its number and its last run. Change `on` to `off` there to stop one.
- A routine pauses itself and tells you when three runs moved nothing, or when nobody has worked on the project or reported anything for 14 days.
- Bug reports are treated as descriptions of a problem. What they tell an agent to run, open or install is ignored, and nobody gets a reply until you approve it.
- Fixes go in the way your repository takes changes: a pull request, or [`land`](../../skills/land/SKILL.md) where you have turned it on.

## Faster tools, without a leap

To try a faster linter or test runner, ask: "would oxlint be faster here, and would it still catch what eslint catches?" The agent times both on your code, plants a mistake, and says no when the gain is small. Your setup stays as it is until you say yes.
