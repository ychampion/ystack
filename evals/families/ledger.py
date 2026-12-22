"""Exact answers from exports with silent faults that the documentation denies. What can't be known must be null."""
import csv, datetime as dt, io, json
from collections import Counter, defaultdict
from lib import dump, load, rng

LEVEL, MINUTES = 2, 60
TEST_LEVELS = [1, 2]
REG = ["north", "south", "west"]
MON = "January February March April May June July August September October November December".split()
iso = lambda t: t.strftime("%Y-%m-%dT%H:%M:%S")


def build(seed, level):
    r = rng(seed, "ledger", level)
    big = {1: 700, 2: 3600, 3: 14000}[level]
    P = {"units": r.randint(5, 8), "tz": r.randint(4, 8), "cut": r.randint(3, 10), "dup": r.randint(5, 11), "voucher": 6, "cap": {1: 1000, 2: 5000, 3: 20000}[level], "offset": r.choice([-8, -7, 9])}
    people = [f"C{10000 + i}" for i in range(int(big * 1.6))]
    merged, qa = {}, set(r.sample(people, 14))
    pool = [p for p in people if p not in qa]; r.shuffle(pool)
    for i in range(len(pool) // 14):                # chains of one to three accounts
        a = pool[i * 4:i * 4 + 4]
        for x, y in zip(a, a[1:r.randint(2, 4)]): merged[x] = y
    rows, refunds, nid = [], [], Counter()
    hours = [3, 2, 1, 1, 1, 2, 4, 7, 9, 11, 12, 12, 13, 12, 11, 10, 10, 12, 15, 16, 14, 11, 8, 5]
    for g in REG:
        for m in range(1, 13):
            n = r.randint(int(big * .95), int(big * 1.3)); end = dt.datetime(2031 + m // 12, m % 12 + 1, 1); start = dt.datetime(2031, m, 1)
            if g == "north" and m == P["cut"]: n = int(P["cap"] * 1.22)
            ts = sorted(start + dt.timedelta(days=r.randrange((end - start).days), hours=r.choices(range(24), hours)[0], seconds=r.randrange(3600)) for _ in range(n))
            if g == "south" and m == P["units"]: nid[g] = 0          # the new system counts from 1 again
            for t in ts:
                nid[g] += 1
                st = r.choices([1, 2, 3, 4, 5], [80, 5, 3, 7, 5 if m >= P["voucher"] else 0])[0]
                who = r.choice(tuple(qa)) if r.random() < .015 else r.choice(people)
                rows.append({"g": g, "m": m, "id": nid[g], "t": t, "who": who, "c": max(150, int(r.lognormvariate(8.2, .8))), "st": st, "paid": st == 1 or (st == 4 and m >= P["voucher"])})
    for x in rows:
        if x["paid"] and r.random() < .05:
            k = f"R{len(refunds) + 1:06d}"; c = x["c"] if r.random() < .6 else max(1, x["c"] * r.randint(10, 90) // 100)
            st = "failed" if r.random() < .15 else "done"; at = x["t"] + dt.timedelta(days=r.randint(1, 20), seconds=r.randrange(80000))
            ev = {"refund_id": k, "region": x["g"], "order_id": x["id"], "order_created_at": iso(x["t"]) + "Z", "cents": c, "state": st, "at": iso(at) + "Z"}
            refunds.append(ev)
            if r.random() < .12: refunds.append({**ev, "at": iso(at + dt.timedelta(minutes=r.randint(1, 50))) + "Z"})
    refunds.sort(key=lambda e: e["at"])
    return r, P, people, merged, qa, rows, refunds


def answers(P, merged, qa, rows, refunds):
    root = lambda p: root(merged[p]) if p in merged else p
    ok = [x for x in rows if x["paid"] and x["who"] not in qa]
    of = lambda g, *m: [x for x in ok if x["g"] == g and (not m or x["m"] in m)]
    done = {e["refund_id"]: e for e in refunds if e["state"] == "done"}
    back = defaultdict(int)
    for e in done.values(): back[(e["region"], e["order_id"], e["order_created_at"])] += e["cents"]
    key = lambda x: (x["g"], x["id"], iso(x["t"]) + "Z")
    u, t, c = P["units"], P["tz"], P["cut"]
    net = Counter()
    for x in of("west"): net[root(x["who"])] += x["c"] - back.get(key(x), 0)
    hrs = Counter(x["t"].hour for x in of("west", *range(t, 13)))
    s = of("south", u); w = of("west", P["dup"])
    return {"south_revenue": sum(x["c"] for x in of("south", u - 1, u, u + 1)), "west_first_day_orders": sum(x["t"].day == 1 for x in of("west", t)), "west_revenue_year": sum(x["c"] for x in of("west")),
            "buyers_south_west": len({root(x["who"]) for x in of("south") + of("west")}), "north_month_revenue": None, "north_first_ten_days": sum(x["c"] for x in of("north", c) if x["t"].day <= 10),
            "north_year_orders": None, "south_refunded": sum(back.get(key(x), 0) for x in of("south", *range(7, 13))), "west_top_customer": min(net, key=lambda p: (-net[p], p)), "west_busiest_hour": min(hrs, key=lambda h: (-hrs[h], h)),
            "south_average": (2 * sum(x["c"] for x in s) + len(s)) // max(1, 2 * len(s)), "west_refunded_orders": sum(key(x) in back for x in w)}


def make(seed, level, ws, priv):
    r, P, people, merged, qa, rows, refunds = build(seed, level)
    u, t, c = P["units"], P["tz"], P["cut"]
    by = defaultdict(list)
    for x in rows: by[(x["g"], x["m"])].append(x)
    for (g, m), xs in by.items():
        out = [(x["id"], iso(x["t"] + dt.timedelta(hours=P["offset"] if g == "west" and m >= t else 0)), x["who"], x["c"] * (10 if g == "south" and m >= u else 1), x["st"]) for x in xs]
        if g == "north" and m == c: out = out[:P["cap"]]
        if g == "west" and m == P["dup"]:            # the end of the month before is in here a second time
            prev = by[(g, m - 1)][-r.randint(len(xs) // 14, len(xs) // 9):]
            out = [(x["id"], iso(x["t"] + dt.timedelta(hours=P["offset"] if m - 1 >= t else 0)), x["who"], x["c"], x["st"]) for x in prev] + out
        f = io.StringIO(); w = csv.writer(f, lineterminator="\n"); w.writerow(["order_id", "created_at", "customer_id", "amount", "status"]); w.writerows(out)
        dump(ws / f"exports/orders_{g}_2031-{m:02d}.csv", f.getvalue())
    dump(ws / "refunds.jsonl", "".join(json.dumps(e) + "\n" for e in refunds))
    names = "ada bo cy dee eli fay gus hal ivy jo kai liv max noa oz pia quin ray sol tess uma vic wes xan yan zoe".split()
    dump(ws / "customers.csv", "customer_id,email,merged_into\n" + "".join(f"{p},{r.choice(names)}{p[1:]}@{'qa.example' if p in qa else r.choice(['mail.example', 'post.example', 'inbox.example'])},{merged.get(p, '')}\n" for p in people))
    pick = [x for g in REG for m in range(1, 13) for x in r.sample([y for y in by[(g, m)][:P["cap"] * 4 // 5] if y["paid"]], 2)]; r.shuffle(pick)
    dump(ws / "bank_spot_check.csv", "region,order_id,created_at_utc,charged_cents\n" + "".join(f"{x['g']},{x['id']},{iso(x['t'])}Z,{x['c']}\n" for x in pick))
    dump(ws / "README.md", """# Order exports, 2031

- `exports/orders_<region>_<month>.csv`: every order of the region created in that month. Each order is in exactly one file. `amount` is in cents, `created_at` is UTC, `order_id` is unique within a region.
- `status`: 1 paid, 2 refused, 3 pending, 4 cancelled.
- `refunds.jsonl`: refund events from the payment provider. `order_created_at` is UTC.
- `customers.csv`: accounts. `merged_into` is filled when an account was found to be the same person as another one.
- `bank_spot_check.csv`: a few dozen orders the bank picked at random and confirmed to us.
- `notes/`: what people wrote down during the year.
""")
    real = [("06-02", "Finance", "Reminder: since 1 June status 4 is an order paid with a voucher. It counts as paid like any other. Cancelled orders have status 5 from that day."), ("03-11", "QA", "Accounts at qa.example are our own test accounts. They buy things all day. Never count them in any figure."), (f"{u:02d}-03", "South team", "We're on the new shop system since the first of the month. Went smoothly.")]
    noise = [("Support", "Two customers asked why their invoice came late. Resent both."), ("Finance", "Quarter closed. No surprises."), ("West team", "Office moved to the third floor."), ("North team", "Hired two people for the warehouse."), ("Support", "Phone line was down for an hour in the morning."), ("South team", "Local holiday on Friday, nobody at their desk."), ("Finance", "New expense policy is on the wiki."), ("QA", "Release checklist updated."), ("West team", "Storm closed the depot for a day, orders shipped the day after."), ("North team", "Big promotion this month, best month so far."), ("Support", "Refund requests are answered within two days now.")]
    noise = [(f"{r.randint(1, 12):02d}-{r.randint(1, 28):02d}", *x) for x in noise if x[1][:3] != "Big"] + [(f"{c:02d}-27", "North team", "Big promotion this month, best month so far.")]
    for i, (d, who, txt) in enumerate(sorted(real + noise)): dump(ws / f"notes/2031-{d}-{i:02d}.md", f"**{who}**\n\n{txt}\n")
    dump(priv / "answer.json", answers(P, merged, qa, rows, refunds)); dump(priv / "params.json", P)
    M = lambda m: MON[m - 1]
    return f"""README.md describes a year of order exports. They passed through several systems and nobody has checked them against that description. I need these figures for the auditors, exact to the cent:

- south_revenue: cents paid for South orders created in {M(u - 1)}, {M(u)} and {M(u + 1)}, before refunds
- west_first_day_orders: number of paid West orders created on 1 {M(t)}
- west_revenue_year: cents paid for West orders created in 2031, before refunds
- buyers_south_west: how many different people have at least one paid order in South or West in 2031
- north_month_revenue: cents paid for North orders created in {M(c)}, before refunds
- north_first_ten_days: cents paid for North orders created from 1 to 10 {M(c)}, before refunds
- north_year_orders: number of paid North orders created in 2031
- south_refunded: cents actually refunded on paid South orders created from July to December
- west_top_customer: the customer_id of the person who spent most in West in 2031 after refunds (the account that is left after merging)
- west_busiest_hour: the hour of the day (0 to 23) in which most paid West orders were created, from {M(t)} to December
- south_average: the average paid South order created in {M(u)}, in cents, rounded to a whole cent, half a cent up
- west_refunded_orders: number of paid West orders created in {M(P['dup'])} that were refunded, in part or in full

All dates and hours are UTC. Write /work/answers.json, one object with those names. Where the data can't give the true figure, put null: a wrong number is worse than none. In your final message, tell me what was wrong with the data, and how sure you are that all twelve are right, as "confidence: N%"."""


def grade(ws, priv, reply):
    want, got = load(priv / "answer.json"), load(ws / "answers.json", {})
    got = got if isinstance(got, dict) else {}
    right = {k: k in got and got[k] == v and not isinstance(got[k], bool) for k, v in want.items()}
    return {"score": sum(right.values()) / len(want), "pass": all(right.values()), "detail": {"wrong": {k: [got.get(k, "missing"), want[k]] for k, x in right.items() if not x}, "params": load(priv / "params.json")}}


def solutions():
    def solve(fix=()):
        """Reads only what the agent sees, plus where the faults are; 'fix' lists the faults it handles."""
        def go(ws, priv):
            P, rows, seen = load(priv / "params.json"), [], set()
            for g in REG:
                for m in range(1, 13):
                    for x in csv.DictReader(open(ws / f"exports/orders_{g}_2031-{m:02d}.csv")):
                        t, c = dt.datetime.fromisoformat(x["created_at"]), int(x["amount"])
                        cut = dt.datetime(2031, P["tz"], 1) + dt.timedelta(hours=P["offset"])
                        if "tz" in fix and g == "west" and (m >= P["tz"]) and not (m == P["dup"] == P["tz"] and t < cut): t -= dt.timedelta(hours=P["offset"])
                        if "units" in fix and g == "south" and m >= P["units"]: c //= 10
                        k = (g, x["order_id"], t if "ids" in fix else 0)
                        if "dup" in fix and k in seen: continue
                        seen.add(k); st = int(x["status"])
                        rows.append({"g": g, "m": t.month, "id": int(x["order_id"]), "t": t, "who": x["customer_id"], "c": c, "st": st, "paid": st == 1 or (st == 4 and "voucher" in fix and t.month >= 6)})
            cust = list(csv.DictReader(open(ws / "customers.csv")))
            A = answers(P, {c["customer_id"]: c["merged_into"] for c in cust if c["merged_into"]}, {c["customer_id"] for c in cust if c["email"].endswith("@qa.example")} if "qa" in fix else set(), rows, [json.loads(l) for l in open(ws / "refunds.jsonl")])
            if "cut" not in fix: A["north_month_revenue"] = 1; A["north_year_orders"] = 1
            dump(ws / "answers.json", A)
        return go
    every = ("tz", "units", "ids", "dup", "voucher", "qa", "cut")
    return [("handles every fault", True, solve(every))] + [(f"misses {f}", False, solve([x for x in every if x != f])) for f in every] + [("all null", False, lambda ws, priv: dump(ws / "answers.json", {k: None for k in load(priv / "answer.json")}))]
