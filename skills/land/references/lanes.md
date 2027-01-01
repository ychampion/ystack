# Lanes: a pull request and a long test run only where a change needs them

An agent that lands ten small changes a day spends most of its time waiting for tests that were never going to fail.
Lanes let a small change in on the checks that fit it, and run the full set on main afterwards, where one run covers many
changes. What can hurt somebody still gets everything first, or a person.

Nothing of this is on until the person adds `"lanes"` to `.land.json` on main.

## Choose the rules for a project

Ask what a mistake on main costs here, and how soon anyone would know. Read the repository for the answers (who uses it,
how it is released, what has been reverted) and ask the person only what it can't tell you.

| The project | `level` | Goes quick | Goes to a person |
| --- | --- | --- | --- |
| A prototype, a hackathon, a script nobody else runs | `throwaway` | Everything, without a review | What spends money or deletes data |
| A product with users, which can be rolled back | `normal` | Words, looks, code with tests of its own, features behind a switch that is off | Payments, sign-in, migrations, prices |
| A library or tool people install straight from main | `normal`, with fewer `hours` | Docs, examples, parts with tests of their own | Releases, anything that runs on someone else's computer |
| Money, health, a client's system, many people harmed at once | `critical` | Nothing | More paths, chosen with the owner |

Then write the rules, show them to the person with what `land lane` would have said about the last 20 changes, and let
them put the file on main:

```json
{
  "checks": {}, "ci": "test.yml",
  "always": ["src/auth/**"],
  "lanes": {
    "level": "normal",
    "quick": {
      "docs": { "paths": ["**/*.md"], "run": "npm run lint:docs" },
      "web": { "paths": ["web/**"], "run": "npx vitest related --run $(cat \"$LAND_FILES\")" }
    },
    "person": ["billing/**", "migrations/**"],
    "until": "2027-02-01"
  }
}
```

- `quick`: which check fits which paths. All that match run. `LAND_FILES` names a file with the changed paths, one a line.
  A change with a path that no quick check covers gets the full set.
- `person`: never landed by an agent, at any level. `always` keeps its meaning: the full set, nothing skipped.
- `lines` (200), `hours` (24), `changes` (10): a bigger change, a full run that is further behind, or more changes since it
  send the next one through the full set, and that run covers the ones before. So a schedule that stops never leaves main
  unchecked for long.
- `until`: the day the trial ends. After it everything gets the full set again until the person decides.

A quick check has to be able to fail. Break something it should catch, see it fail, and put it back.

`throwaway` has no limits on size or time. Money, guards and a main that fails still count there.

## The full set, later

- **A public repository on GitHub:** leave the workflow running on every push to main. It costs nothing, nobody waits for
  it, and `land sweep` reads its result.
- **A private one:** take main out of the workflow's `push` trigger and sweep on a schedule.
- **Before a release, always:** `land sweep`.

What the scheduled agent gets, once the person agrees to a schedule:

```
In <repository>: node <land skill>/scripts/land.mjs start sweep, install what the project needs in that worktree, then run
land sweep there and do what it says. Then land tidy. Report only when something was undone or when neither a fix nor the
undo worked.
```

A sweep runs a failing set twice before it blames anyone, so a flaky test undoes nobody's work. It takes out only what came
in through `land`; what a person put on main stays.

## Did it work?

`land report 21` reads main's own history: how many changes went each way and why, how long they waited, which quick ones
broke main and for how long. Decide after 20 quick changes or three weeks, whichever is later:

- **More than 1 in 20 broke main:** take those paths out of `quick`, or give them a check that would have caught it.
- **Nothing broke, and the full set never failed on anything:** that may only say the tests can't fail. Plant a bug on a
  branch first.
- **Most changes still go the full way:** the reasons are in the report. Either the paths under `always` are too wide, or
  this project gains more from a faster full set (`perf-loop`) than from lanes.
