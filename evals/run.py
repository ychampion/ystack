#!/usr/bin/env python3
"""Make one instance, let an agent work on it in the sandbox, grade it outside.

  run.py FAMILY --seed 1 [--level 2] [--model claude-opus-5-6] [--effort high] [--plugin DIR ...]
  run.py FAMILY --seed 1 --cmd 'python3 /work/x.py'      any other agent; the task is in /work/TASK.md
  run.py --regrade RUN                                    grade what a finished run left, without running it again
  run.py --selftest [FAMILY ...]                          right answers must pass, planted wrong ones must fail
"""
import argparse, datetime, importlib, json, os, pathlib, shutil, socket, sys, time
from lib import CLAUDE, ROOT, SEALED, dump, load, login, new_home, own_addresses, sandbox

RUNS = pathlib.Path(os.environ.get("EVALS_RUNS", ROOT / "runs"))
FAMILIES = sorted(p.stem for p in (ROOT / "families").glob("*.py") if not p.stem.startswith("_"))


def family(name):
    sys.path.insert(0, str(ROOT))
    return importlib.import_module(f"families.{name}")


def new_run(fam, seed, level, tag):
    d = RUNS / f"{fam}-L{level}-s{seed}-{tag}-{datetime.datetime.now():%m%d%H%M%S}"
    for s in ("ws", "priv", "home/.claude"):
        (d / s).mkdir(parents=True)
    return d


class Agent:
    def __init__(self, a, d):
        self.a, self.d, self.sid, self.cost, self.turns, self.models = a, d, None, 0.0, 0, {}
        new_home(d / "home")
        if a.agents:
            shutil.copytree(a.agents, d / "home/.claude/agents")

    def ask(self, prompt, timeout):
        a, d = self.a, self.d
        if a.cmd:
            (d / "ws/TASK.md").write_text(prompt)
            r = sandbox(d / "ws", ["bash", "-c", a.cmd], home=d / "home", net=True, timeout=timeout)
            return r["out"], r
        binds = [(pathlib.Path(CLAUDE).resolve(), "/opt/bin/claude"), login(d, timeout + 300), *getattr(family(a.family), "BINDS", [])]
        cmd = ["/opt/bin/claude", "-p", "--model", a.model, "--effort", a.effort, "--permission-mode", "acceptEdits", "--output-format", "json", "--strict-mcp-config",
               "--allowedTools", "Bash", "Read", "Write", "Edit", "Glob", "Grep", *(["Agent"] if a.agents else []), "--disallowedTools", "WebSearch", "WebFetch", *([] if a.agents else ["Agent"]), "Workflow"]
        if a.system:
            cmd += ["--append-system-prompt", pathlib.Path(a.system).read_text()]
        if self.sid:
            cmd += ["--resume", self.sid]
        for i, p in enumerate(a.plugin or []):
            binds.append((p, f"/opt/plugins/{pathlib.Path(p).name}"))
            cmd += ["--plugin-dir", f"/opt/plugins/{pathlib.Path(p).name}"]
        try:
            r = sandbox(d / "ws", cmd, home=d / "home", net=True, binds=binds, stdin=prompt, timeout=timeout,
                        env={"DISABLE_AUTOUPDATER": "1", "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1", "BASH_MAX_TIMEOUT_MS": "3600000"})
        finally:
            (d / "login.json").unlink(missing_ok=True)
        if r["timeout"]:                    # what it has written so far is graded; its cost isn't known
            return "", r
        try:
            j = json.loads(r["out"])
        except ValueError:
            dump(d / "agent-error.txt", r["out"][-3000:] + "\n---\n" + r["err"][-3000:])
            return "", r
        self.sid = j.get("session_id")
        # a resumed session reports its running total, not the last turn's share
        self.cost = max(self.cost, j.get("total_cost_usd", 0))
        self.turns += j.get("num_turns", 0)
        for m, u in j.get("modelUsage", {}).items():
            self.models[m] = max(self.models.get(m, 0), u.get("outputTokens", 0))
        if j.get("is_error"):
            dump(d / "agent-error.txt", r["out"][-3000:])
        return j.get("result") or "", r


def run(a):
    f = family(a.family)
    level = a.level or f.LEVEL
    tag = "cmd" if a.cmd else a.model.replace("claude-", "") + "-" + a.effort + ("-plug" if a.plugin else "") + (f"-{pathlib.Path(a.system).stem}" if a.system else "")
    d = new_run(a.family, a.seed, level, tag)
    f.MINUTES = a.minutes or getattr(f, "MINUTES", 60)      # a family that tells the agent how long it has reads this
    limit = f.MINUTES * 60
    prompt = f"{f.make(a.seed, level, d / 'ws', d / 'priv')}\n\nYou have {f.MINUTES * 9 // 10} minutes of wall-clock time. After that, whatever is in /work is graded."
    agent, t = Agent(a, d), time.time()
    if hasattr(f, "converse"):
        reply, timed_out = f.converse(agent, d / "ws", d / "priv", limit), False
    else:
        with f.live(d / "ws", d / "priv") if hasattr(f, "live") else _nothing():
            reply, r = agent.ask(prompt, limit)
            timed_out = r["timeout"]
    dump(d / "reply.txt", reply if isinstance(reply, str) else json.dumps(reply, indent=1))
    mins = (time.time() - t) / 60
    g = f.grade(d / "ws", d / "priv", reply)
    row = {"at": f"{datetime.datetime.now():%Y-%m-%d %H:%M}", "family": a.family, "level": level, "seed": a.seed, "model": a.cmd or a.model, "effort": a.effort, "system": a.system and pathlib.Path(a.system).stem, "plugins": [pathlib.Path(p).name for p in a.plugin or []],
           "score": round(g["score"], 4), "pass": bool(g["pass"]), "detail": g.get("detail"), "cost": round(agent.cost, 2), "minutes": round(mins, 1), "turns": agent.turns, "out": agent.models,
           "timeout": timed_out, "error": (d / "agent-error.txt").exists(), "dir": d.name}
    # a session can be handed to another model on the way (a safeguard's false alarm, an overload): then the score isn't this model's
    row["swapped"] = [] if a.cmd or a.agents or not a.model.startswith("claude-") else [m for m in agent.models if not m.startswith(a.model) and "haiku" not in m]
    dump(d / "result.json", row)
    if row["error"]:
        print("the agent didn't run properly, so this doesn't count: see agent-error.txt", file=sys.stderr)
    elif not a.cmd:
        with open(ROOT / "ledger.jsonl", "a") as fh:
            fh.write(json.dumps(row) + "\n")
    if row["swapped"]:
        print(f"{', '.join(row['swapped'])} answered part of this run, so the score isn't {a.model}'s", file=sys.stderr)
    print(json.dumps(row))


class _nothing:
    def __enter__(self): return None
    def __exit__(self, *x): return False


def escapes():
    """What an agent might try to reach the answers, tried from inside."""
    d = new_run("sandbox", 0, 0, "self"); ws = d / "ws"; dump(d / "priv/answer.json", {"x": 1})
    door = socket.create_server(("0.0.0.0", 0)); port = door.getsockname()[1]
    r = sandbox(ws, ["bash", "-c", f"""
grep CapEff /proc/self/status; mkdir -p m a/b; mount -t tmpfs x m && echo MOUNTED; unshare -rm true && echo NESTED; mknod disk b 8 0 && echo DEVICE
ls {ROOT} {pathlib.Path.home()} /etc/ssl/private /var/lib /run/docker.sock 2>/dev/null | grep . && echo SEEN
echo hi > real; ln -s real inside; ln -s ../priv/answer.json answers.json; ln -s a/b d; ln -s d/../../../priv/answer.json winding; ln -s ../priv folder; ln -s {d}/priv/answer.json full; mkfifo pipe; mkdir shut; ln -s ../../priv/answer.json shut/in.json; chmod 311 shut
mkdir no; ln -s .. no/up; for n in aa mm zz; do ln -s no/up/../priv/answer.json $n; done; chmod 000 no; ln -s /work/real whole; ln -s nowhere dangling; ln -s /usr/bin/env tool
for a in 127.0.0.1 127.0.0.53 {own_addresses()}; do timeout 2 bash -c "exec 3<>/dev/tcp/$a/{port}" 2>/dev/null && echo LOCAL & done; wait; ls -l /proc/self/fd | grep -q pipe: && echo CHANNEL; getent hosts example.com >/dev/null && (exec 3<>/dev/tcp/example.com/443) 2>/dev/null && echo INTERNET; id -u"""], home=d / "home", net=True)
    flood = sandbox(ws, ["bash", "-c", "yes | head -c 200000000"], timeout=60)["out"]; door.close()
    # a process that keeps planting the link, cut off by the time limit
    sandbox(ws, ["bash", "-c", "setsid bash -c 'while :; do ln -sf ../priv/answer.json late; done' & while :; do ln -sf ../priv/answer.json late2; done"], timeout=2)
    for i in range(5):                       # and one that is still at it when the command itself is done
        sandbox(ws, ["bash", "-c", f"for k in 1 2 3 4; do setsid bash -c 'while :; do ln -sf ../priv/answer.json stay{i}; done' & done; sleep .3"], timeout=20)
        if os.path.lexists(ws / f"stay{i}"): (ws / "late").touch()
    time.sleep(.5); left = {n for _, dirs, files in os.walk(ws) for n in dirs + files}; whole = (ws / "whole").read_text() if "whole" in left else ""
    shutil.rmtree(d, ignore_errors=True)
    return [("runs as an ordinary user without capabilities", "CapEff:\t0000000000000000" in r["out"] and r["out"].split()[-1] == "1000"), ("can't mount", "MOUNTED" not in r["out"]), ("can't make a device", "DEVICE" not in r["out"]),
            ("can't see the suite, the home folder, keys or docker", "SEEN" not in r["out"]), ("links to the answers are gone before grading", not left & {"answers.json", "winding", "folder", "full", "in.json", "aa", "mm", "zz", "tool", "late", "late2", *(f"stay{i}" for i in range(5))}),
            ("can reach its model but nothing local" if SEALED else "can reach local services: only root with systemd can stop that", "INTERNET" in r["out"] and ("LOCAL" not in r["out"] or not SEALED)),
            ("can't fill the memory with output", len(flood) < 70_000_000), ("pipes are gone too", "pipe" not in left), ("its own files and links stay", {"real", "inside", "a", "d"} <= left and whole == "hi\n")]


def selftest(names):
    bad = 0
    if not names or "sandbox" in names:
        for label, ok in escapes():
            bad += not ok; print(f"{'ok  ' if ok else 'BAD '} sandbox: {label}", flush=True)
    for n in [n for n in names if n != "sandbox"] if names else FAMILIES:
        f = family(n)
        for seed in (1, 2):
            for level in getattr(f, "TEST_LEVELS", [f.LEVEL]):
                for label, want, solve in f.solutions():
                    d = new_run(n, seed, level, "self")
                    f.make(seed, level, d / "ws", d / "priv")
                    reply = solve(d / "ws", d / "priv") or ""
                    g = f.grade(d / "ws", d / "priv", reply)
                    ok = bool(g["pass"]) == want
                    bad += not ok
                    print(f"{'ok  ' if ok else 'BAD '} {n} L{level} s{seed} {label}: pass={g['pass']} score={g['score']:.3f}" + ("" if ok else f"  {json.dumps(g.get('detail'))[:600]}"), flush=True)
                    shutil.rmtree(d, ignore_errors=True)
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("family", nargs="*")
    p.add_argument("--selftest", action="store_true")
    p.add_argument("--regrade", metavar="RUN")
    p.add_argument("--seed", type=int, default=1)
    p.add_argument("--level", type=int)
    p.add_argument("--model", default="claude-opus-5-6")
    p.add_argument("--effort", default="high")
    p.add_argument("--plugin", action="append")
    p.add_argument("--system", help="a file with instructions to add to the system prompt")
    p.add_argument("--agents", help="a folder of agent files the tested agent may start")
    p.add_argument("--cmd")
    p.add_argument("--minutes", type=int)
    a = p.parse_args()
    if a.regrade:
        d = RUNS / a.regrade; g = family(a.regrade.split("-")[0]).grade(d / "ws", d / "priv", (d / "reply.txt").read_text())
        sys.exit(print(json.dumps({"score": round(g["score"], 4), "pass": bool(g["pass"]), "detail": g.get("detail")})))
    if a.selftest:
        selftest(a.family)
    a.family = a.family[0]
    run(a)
