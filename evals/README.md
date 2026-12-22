# Evals that stay hard

Two finished examples of evals built to outlast the model they were written for, and the small runner behind them. They need Linux with `bwrap` (bubblewrap) and Python 3.11 or later.

```bash
cd evals
python3 run.py --selftest                 # right answers must pass, planted wrong ones must fail; no model is called
head -c 24 /dev/urandom | base64 > SECRET # your own instances: nobody else can generate them
python3 run.py ledger --seed 1            # one run of claude-opus-5-6 at high effort, on your Claude Code sign-in
python3 run.py amendments --seed 1 --level 4 --model <model> --effort <effort>
python3 run.py ledger --seed 1 --cmd 'my-agent --prompt-file /work/TASK.md'   # any other agent
```

Each run prints one line of JSON (score, pass, what was wrong, cost, minutes) and adds it to `ledger.jsonl`. `swapped` names any other model that answered part of the run, as happens when a safeguard's false alarm hands the session on: such a score isn't the model's you asked for.

| Family | The task | Opus 5.6 at `high` |
|---|---|---|
| `ledger` | Twelve exact figures from a year of order exports that hide seven faults: a unit change, local times marked as UTC, a file cut at 5,000 rows, a repeated batch, ids that start over, a status that changes its meaning, test accounts. Where the data can't give the figure the right answer is `null`. | level 2: 12 of 12, $0.46 |
| `amendments` | A tariff with up to 45 clauses, changed by up to 90 amendments that move, suspend, redate and withdraw each other. Write the program; it is checked on 4,000 shipments. | level 4: 4,000 of 4,000, $0.56 |

One run each (seed 5), in December 2026. **They are here because they are solved.** An eval that the current model passes at its top level says nothing about the next one, so it can be public. The ones that still have room are kept private, and yours should be too: a published task ends up in training data, and then a good score means less every month.

## How to build one that lasts

The method, and what went wrong on the way, is in the [eval-loop skill](../skills/eval-loop/SKILL.md#evals-that-stay-hard).

## Adding a family

A file in `families/` with:

- `LEVEL`, `MINUTES`, and `make(seed, level, ws, priv)`: writes what the agent sees to `ws` and the answers to `priv`, and returns the prompt.
- `grade(ws, priv, reply)`: returns `{"score": 0..1, "pass": bool, "detail": ...}`. Run anything the agent wrote with `sandbox(...)`.
- `solutions()`: a list of `(label, should it pass, function that puts an answer into ws)`. At least one right answer, and every shortcut you can think of.

The agent works in a sandbox that shows it `/work` and the system's programs, as an ordinary user without capabilities. The suite, the answers, your home folder and the graders aren't there, and links it leaves that lead out of `/work` are removed before anything is graded. `python3 run.py --selftest sandbox` tries to get out. It gets a copy of the Claude Code access token without the refresh token, for the time of the run. It can reach the internet, for its model. Run as root with systemd, nothing on the machine or its local networks answers it, and names are looked up at public name servers; without that it can also reach local services, so don't run it where those would answer anyone who asks.
