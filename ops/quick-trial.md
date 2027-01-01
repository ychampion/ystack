# The quick-change trial

Off until `.land.json` on main has `"lanes"`. It ends by itself on January 23, 2027.

**Goes quick** (one review and [`quick.mjs`](quick.mjs), a few seconds): docs, skills, agent files, extras, tests and `ops/`, up to 400 lines. **Gets every test first:** the code of every mod, guards, hooks, `setup`, `land` itself, the plugins for other agents, and the files under `always`.

**The full set** keeps running on every push to main, as it did before, so nothing new is paid for and a break shows within minutes. While it fails, the quick lane is closed. Once a day an agent runs `land sweep` and does what it says; that costs no test run when main is fine.

**It ends early** when one of these happens. The agent that sees it sends every change through the full set (`--full`), tells the maintainer, and proposes taking `"lanes"` out:

- Two quick changes have broken main.
- One break took more than a day to find, or reached people who install ystack from main.
- A quick change weakened a guard, a hook or `setup`.
- An agent used the quick lane for something that belonged to a person.

**What decides it on January 23:** `land report 21`. Keep it if at least 20 changes went quick and at most one broke main. Under 20, it hasn't saved enough to matter here.
