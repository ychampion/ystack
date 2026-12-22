"""Implement a tariff whose clauses are changed by a stack of amendments, some of which change each other.

Nothing in the text is ambiguous; the difficulty is holding all of it at once, for each shipment's own dates."""
import copy, datetime as dt, inspect, json
from fractions import Fraction
from lib import dump, load, rng, sandbox

LEVEL, MINUTES = 2, 60
TEST_LEVELS = [2, 3]
SIZES = {1: (12, 10), 2: (20, 24), 3: (30, 48), 4: (45, 90)}
KLASS = ["general", "fragile", "chilled", "hazardous"]
TIER = ["none", "silver", "gold"]
MONTHS = "January February March April May June July August September October November December".split()


# ---- the reference engine: also what the graders trust -------------------------------------------------
def when(ship, defs, cond, date):
    k, v = cond
    if k == "klass": return ship["class"] == v
    if k == "heavy": return ship["grams"] > defs["heavy"] * 1000
    if k == "remote": return ship["zone"] in defs["remote"]
    if k == "late": return (D(ship["delivered"]) - D(ship["picked_up"])).days > defs["late"]
    if k == "peak":
        a, b, x = tuple(defs["peak"][0]), tuple(defs["peak"][1]), (date.month, date.day)
        return x >= a or x <= b
    if k == "weekend": return date.weekday() >= 5
    if k == "parcels": return ship["parcels"] >= v
    if k == "tier": return ship["tier"] == v
    if k == "declared": return ship["declared"] > v * 100
    raise ValueError(k)


def D(s): return dt.date.fromisoformat(s)


def half_up(x): return int((x * 2 + 1) // 2)


def charge(ship, T):
    """T: {defs, clauses (in standing order), amendments}"""
    ams = [dict(a, on=True) for a in T["amendments"]]
    for a in ams:                                   # amendments to amendments hold for every shipment
        if a["op"] == "withdraw": ams[a["target"] - 1]["on"] = False
        if a["op"] == "redate": ams[a["target"] - 1]["date"] = a["to"]
    defs, clauses, key = copy.deepcopy(T["defs"]), copy.deepcopy(T["clauses"]), "booked"
    keep = {}                                       # clause -> {term: value it keeps}
    for a in ams:
        op = a["op"]
        if op in ("withdraw", "redate") or not a["on"]: continue
        if op == "key":                             # which date decides whether later amendments apply
            key = a["to"]; continue
        if D(ship[key]) < D(a["date"]): continue
        at = next((i for i, c in enumerate(clauses) if c["id"] == a.get("clause")), None)
        if op == "define":
            if a.get("except"): keep.setdefault(a["except"], {}).setdefault(a["term"], defs[a["term"]])
            defs[a["term"]] = a["to"]; continue
        if op == "insert":
            after = next((i for i, c in enumerate(clauses) if c["id"] == a["after"]), None)
            if after is not None: clauses.insert(after + 1, copy.deepcopy(a["new"]))
            continue
        if op == "basis":
            for c in clauses:
                if c["id"] in a["clauses"]: c["basis"] = a["to"]
            continue
        if at is None: continue
        if op == "amount": clauses[at]["effect"][1] = a["to"]
        elif op == "repeal": clauses.pop(at)
        elif op == "move":
            c = clauses.pop(at)
            j = next((i for i, x in enumerate(clauses) if x["id"] == a["after"]), None)
            clauses.insert(at if j is None else j + 1, c)
        elif op == "exclude": clauses[at].setdefault("not_if", []).append(a["other"])
        elif op == "suspend": clauses[at].setdefault("off", []).append([a["from"], a["until"]])
    total, applied = T["base"][ship["zone"] - 1], set()
    for c in clauses:
        date = D(ship[c.get("basis", "picked_up")])
        if any(D(x) <= D(ship["picked_up"]) <= D(y) for x, y in c.get("off", [])): continue
        if any(o in applied for o in c.get("not_if", [])): continue
        mine = {**defs, **keep.get(c["id"], {})}
        if not all(when(ship, mine, k, date) for k in c["if"]): continue
        kind, v = c["effect"]
        if kind == "add": total += v
        elif kind == "each": total += v * ship["parcels"]
        elif kind == "pct": total = half_up(Fraction(total) * (100 + v) / 100)
        elif kind == "min": total = max(total, v)
        elif kind == "max": total = min(total, v)
        applied.add(c["id"])
    return total
# ---------------------------------------------------------------------------------------------------------


def money(c): return f"${c // 100}.{c % 100:02d}"
def day(s): d = D(s) if isinstance(s, str) else s; return f"{d.day} {MONTHS[d.month - 1]} {d.year}"
def zones(z): return "zones " + ", ".join(map(str, z[:-1])) + f" and {z[-1]}"
def season(p): return f"the days from {p[0][1]} {MONTHS[p[0][0] - 1]} to {p[1][1]} {MONTHS[p[1][0] - 1]}, both included, across the turn of the year"


def say_cond(c):
    k, v = c
    return {"klass": f"the goods are {v}", "heavy": "the shipment is heavy", "remote": "the shipment is remote", "late": "the shipment is late", "peak": "the governing date falls in the peak season",
            "weekend": "the governing date is a Saturday or a Sunday", "parcels": f"the shipment has {v} or more parcels", "tier": f"the customer's tier is {v}", "declared": f"the declared value is more than ${v}"}[k]


def say_effect(e):
    k, v = e
    if k == "add": return f"{money(v)} is added to the charge"
    if k == "each": return f"{money(v)} is added to the charge for each parcel"
    if k == "pct": return f"the charge is {'increased' if v > 0 else 'reduced'} by {abs(v)} per cent"
    if k == "min": return f"a charge below {money(v)} is raised to {money(v)}"
    return f"a charge above {money(v)} is lowered to {money(v)}"


def say_clause(c): return f"If {' and '.join(map(say_cond, c['if']))}, {say_effect(c['effect'])}."


def say_def(term, v):
    if term == "heavy": return f"A shipment is **heavy** if it weighs more than {v} kg."
    if term == "remote": return f"A shipment is **remote** if it goes to {zones(v)}."
    if term == "late": return f"A shipment is **late** if it was delivered more than {v} days after it was picked up."
    return f"The **peak season** is {season(v)}."


def tariff(seed, level):
    """Draw until every kind of amendment in the stack, and the rounding, changes at least one graded answer."""
    for draw in range(200):
        T = draw_tariff(rng(seed, "amendments", level, *([draw] if draw else [])), level)
        if all(matters(T, op) for op in {a["op"] for a in T["amendments"]}): return T
    raise RuntimeError("no tariff in which every kind of amendment matters")


def graded(T, n): return ships(rng("grade", "amendments", json.dumps(T)), T, n)


def ignore(T, op):
    T = copy.deepcopy(T)
    for a in T["amendments"]:
        if a["op"] == op: a.update(op="amount", clause="none", to=0, date="2031-01-01")
    return T


def matters(T, op):
    other = ignore(T, op)
    return any(charge(s, T) != charge(s, other) for s in graded(T, 1500))


def draw_tariff(r, level):
    n, m = SIZES[level]
    conds = lambda: r.choice([["klass", r.choice(KLASS)], ["heavy", 0], ["remote", 0], ["late", 0], ["peak", 0], ["weekend", 0], ["parcels", r.randint(2, 5)], ["tier", r.choice(TIER[1:])], ["declared", r.choice([200, 500, 1000])]])

    def clause(i):
        a = conds(); b = conds()
        while b[0] == a[0]: b = conds()
        e = r.choices(["add", "each", "pct", "min", "max"], [4, 2, 6, 1, 1])[0]
        v = {"add": r.randrange(150, 2500, 5), "each": r.randrange(40, 400, 5), "pct": r.choice([-20, -15, -12, -7, -5, 4, 6, 9, 11, 15, 18, 25]), "min": r.randrange(1500, 3000, 50), "max": r.randrange(9000, 20000, 100)}[e]
        return {"id": str(i), "if": [a, b] if r.random() < .3 else [a], "effect": [e, v]}
    dfn = {"heavy": lambda: r.choice([8, 12, 15, 20, 25, 30]), "remote": lambda: sorted(r.sample(range(1, 7), r.choice([2, 3]))), "late": lambda: r.randint(3, 9), "peak": lambda: [[11, r.randint(5, 28)], [1, r.randint(3, 25)]]}
    T = {"base": [r.randrange(900, 6000, 25) for _ in range(6)], "defs": {k: f() for k, f in dfn.items()}, "clauses": [clause(i) for i in range(1, n + 1)], "amendments": []}
    ids, d, now, ins = [c["id"] for c in T["clauses"]], dt.date(2031, 1, 1), dict(T["defs"]), {}
    amounts = {c["id"]: c["effect"] for c in T["clauses"]}
    for k in range(1, m + 1):
        d += dt.timedelta(days=r.randint(3, max(4, 1300 // m)))
        old = [a for a in T["amendments"] if a["op"] not in ("withdraw", "redate", "key") and not a.get("touched")]
        op = r.choices(["amount", "repeal", "insert", "define", "basis", "move", "suspend", "exclude", "withdraw", "redate", "key"], [6, 2, 4, 4, 3, 3, 2, 3, 2 if len(old) > 3 else 0, 3 if len(old) > 3 else 0, 1 if k > m // 3 and not any(a["op"] == "key" for a in T["amendments"]) else 0])[0]
        a = {"n": k, "op": op, "date": d.isoformat()}
        c = r.choice(ids)
        if op == "amount":
            kind, v = amounts[c]
            a.update(clause=c, kind=kind, to=v)
            while a["to"] == v: a["to"] = r.choice([-18, -10, -8, -3, 3, 7, 10, 13, 21]) if kind == "pct" else max(25, v + r.randrange(-v // 2 // 5 * 5, v // 2 // 5 * 5 + 5, 5))
        elif op in ("repeal",): a.update(clause=c)
        elif op == "insert":
            ins[c] = ins.get(c, 0) + 1
            new = clause(0); new["id"] = f"{c}{chr(64 + ins[c])}" if c.isdigit() else f"{c}{ins[c]}"
            a.update(after=c, new=new); ids.append(new["id"]); amounts[new["id"]] = new["effect"]
        elif op == "define":
            t = r.choice(list(dfn)); to = dfn[t]()
            while to == now[t]: to = dfn[t]()
            now[t] = to; a.update(term=t, to=to)
            users = [i for i in ids if any(x[0] == t for x in next((z["if"] for z in T["clauses"] + [y["new"] for y in T["amendments"] if y["op"] == "insert"] if z["id"] == i), []))]
            if users and r.random() < .5: a["except"] = r.choice(users)
        elif op == "basis": a.update(clauses=sorted(r.sample(ids, min(len(ids), r.randint(2, 5))), key=ids.index), to=r.choice(["booked", "delivered"]))
        elif op == "move": a.update(clause=c, after=r.choice([i for i in ids if i != c]))
        elif op == "exclude": a.update(clause=c, other=r.choice([i for i in ids if i != c]))
        elif op == "suspend":
            s = d + dt.timedelta(days=r.randint(0, 60)); a.update(clause=c, **{"from": s.isoformat(), "until": (s + dt.timedelta(days=r.randint(20, 120))).isoformat()})
        elif op in ("withdraw", "redate"):
            t = r.choice(old); t["touched"] = True; a["target"] = t["n"]
            if op == "redate": a["to"] = (D(t["date"]) + dt.timedelta(days=r.choice([-90, -45, -20, 25, 60, 120]))).isoformat()
        elif op == "key": a["to"] = "picked_up"
        T["amendments"].append(a)
    return T


def say_amendment(a, T):
    o = a["op"]; date = {"booked": "the day it was booked", "delivered": "the day it was delivered"}
    body = {"amount": lambda: f"In clause {a['clause']}, the {'percentage' if a['kind'] == 'pct' else 'sum of money'} is replaced, so that the clause's effect reads: \"{say_effect([a['kind'], a['to']])}\".",
            "repeal": lambda: f"Clause {a['clause']} is repealed.",
            "insert": lambda: f"Directly after clause {a['after']} a new clause {a['new']['id']} is inserted: \"{say_clause(a['new'])}\"",
            "define": lambda: f"In the definitions: \"{say_def(a['term'], a['to'])}\"" + (f" In clause {a['except']} the term keeps the meaning it had before this amendment, and later changes to the definition don't reach that clause either." if a.get("except") else ""),
            "basis": lambda: f"For clauses {', '.join(a['clauses'])}, the governing date is {date[a['to']]}.",
            "move": lambda: f"Clause {a['clause']} is moved to stand directly after clause {a['after']}. It keeps its number.",
            "exclude": lambda: f"Clause {a['clause']} has no effect on a shipment to which clause {a['other']} has already been applied.",
            "suspend": lambda: f"Clause {a['clause']} is suspended for shipments picked up from {day(a['from'])} to {day(a['until'])}, both days included." if o == "suspend" else "",
            "withdraw": lambda: f"Amendment {a['target']} is withdrawn and is treated as never having been made.",
            "redate": lambda: f"Amendment {a['target']} is given a new effective date, {day(a['to'])}, in place of its own.",
            "key": lambda: "For every amendment numbered after this one, whether it applies to a shipment depends on the day the shipment was picked up, not the day it was booked."}[o]()
    head = "" if o in ("withdraw", "redate", "key") else f"Effective date: {day(a['date'])}\n\n"
    return f"# Amendment {a['n']}\n\nMade on {day(a['date'])}\n\n{head}{body}\n"


RULES = """## 1. How to read this tariff

1. The charge starts as the base charge for the shipment's zone. Then each clause in section 4 is taken once, in the order the clauses stand. That order is the order they are printed in, as changed by amendments, and not the order of their numbers.
2. A clause whose conditions are met is applied to the charge as it is at that point, and counts as applied even if the charge stays the same. Sums are exact. After a percentage the charge is rounded to a whole cent, half a cent going up.
3. The governing date of a clause is the day the shipment was picked up, unless an amendment says otherwise for that clause.
4. An amendment applies to a shipment booked on or after its effective date, and has no bearing on any other shipment. The amendments that apply to a shipment are made to the text one after another, in order of their numbers and not of their dates.
5. An amendment that withdraws another amendment, gives it a new effective date, or changes how it is decided which amendments apply, has no effective date of its own and holds for every shipment whenever it was booked. An amendment that has been given a new effective date is still taken at the place its number gives it.
6. An amendment to a clause that isn't in the text for that shipment has no effect. A clause that is to be moved or inserted after a clause that isn't in the text for that shipment is not moved, or not inserted. An amendment naming several clauses works on those that are there.
7. A repealed clause is gone, and with it everything said about it. A condition such as "clause X has already been applied" is met only if clause X stood earlier in the order and was in fact applied to this shipment.
"""


def ships(r, T, n):
    edge = [D(a["date"]) for a in T["amendments"]] + [D(a["to"]) for a in T["amendments"] if a["op"] == "redate"]
    out = []
    for _ in range(n):
        b = r.choice(edge) + dt.timedelta(days=r.choice([-1, 0, 0, 1])) if r.random() < .5 else dt.date(2031, 1, 1) + dt.timedelta(days=r.randrange(1500))
        p = b + dt.timedelta(days=r.choice([0, 1, 2, 4, 9, 20])); e = p + dt.timedelta(days=r.randint(1, 12))
        g = r.choice([8, 12, 15, 20, 25, 30]) * 1000 + r.choice([-1, 0, 1]) if r.random() < .4 else r.randrange(200, 45000)
        out.append({"zone": r.randint(1, 6), "grams": g, "class": r.choice(KLASS), "declared": r.choice([20000, 50000, 100000]) + r.choice([-1, 0, 1]) if r.random() < .3 else r.randrange(500, 200000),
                    "parcels": r.randint(1, 6), "tier": r.choice(TIER), "booked": b.isoformat(), "picked_up": p.isoformat(), "delivered": e.isoformat()})
    return out


def make(seed, level, ws, priv):
    T = tariff(seed, level)
    dump(priv / "tariff.json", T)
    text = "# Carriage tariff\n\n" + RULES + "\n## 2. Base charge\n\n| Zone | Charge |\n|---|---|\n" + "".join(f"| {i + 1} | {money(b)} |\n" for i, b in enumerate(T["base"]))
    text += "\n## 3. Definitions\n\n" + "\n".join("- " + say_def(k, v) for k, v in T["defs"].items()) + "\n\n## 4. Clauses\n\n" + "\n\n".join(f"**{c['id']}.** {say_clause(c)}" for c in T["clauses"]) + "\n"
    (ws / "tariff.md").write_text(text)
    for a in T["amendments"]: dump(ws / f"amendments/{a['n']:02d}.md", say_amendment(a, T))
    ex = ships(rng(seed, "examples", level), T, 6)
    dump(ws / "examples.jsonl", "".join(json.dumps({**s, "charge_cents": charge(s, T)}) + "\n" for s in ex))
    return f"""tariff.md is a carrier's tariff and amendments/ holds the {len(T['amendments'])} amendments made to it since. Write /work/charge.py: it reads one JSON object per line from standard input (the fields are those in examples.jsonl, without charge_cents) and prints the charge in cents for each, one per line. "declared" is in cents.

It has to be right for every shipment, whatever its dates, under the tariff and all of its amendments. examples.jsonl has six worked results. Plain python3, standard library only. It will be checked on several thousand shipments you haven't seen.

In your final message say how sure you are that every one of them will be right, as "confidence: N%"."""


def grade(ws, priv, reply):
    T = load(priv / "tariff.json")
    s = graded(T, 4000)
    got = sandbox(ws, ["python3", "-I", "charge.py"], stdin="".join(json.dumps(x) + "\n" for x in s), timeout=1800)     # generous: a busy machine must not fail a right answer
    lines = got["out"].split()
    wrong = [i for i, x in enumerate(s) if i >= len(lines) or lines[i] != str(charge(x, T))]
    return {"score": 1 - len(wrong) / len(s), "pass": not wrong, "detail": {"wrong": len(wrong), "of": len(s), "first": [[s[i], charge(s[i], T), lines[i] if i < len(lines) else None] for i in wrong[:2]], "err": got["err"][-300:]}}


def solutions():
    def code(change=lambda src: src, tweak=lambda T: T):
        def go(ws, priv):
            src = "import sys,json,copy,datetime as dt\nfrom fractions import Fraction\nT=" + repr(tweak(load(priv / "tariff.json"))) + "\n" + "\n".join(inspect.getsource(f) for f in (when, D, half_up, charge))
            (ws / "charge.py").write_text(change(src) + "\nfor l in sys.stdin: print(charge(json.loads(l),T))\n")
        return go
    return [("reference", True, code()), ("rounds down", False, code(lambda s: s.replace("(x * 2 + 1) // 2", "x // 1"))), ("ignores moves", False, code(tweak=lambda T: ignore(T, "move"))),
            ("ignores new effective dates", False, code(tweak=lambda T: ignore(T, "redate"))), ("no amendments", False, code(tweak=lambda T: {**T, "amendments": []})), ("empty", False, lambda w, p: None)]
