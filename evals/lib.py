"""Shared parts: seeded randomness, the sandbox the tested agent runs in, and helpers for graders."""
import json, os, pathlib, random, re, select, shutil, signal, stat, subprocess, sys, tempfile, time

ROOT = pathlib.Path(__file__).resolve().parent
CLAUDE = os.environ.get("EVALS_CLAUDE", shutil.which("claude") or "claude")
LOGIN = pathlib.Path(os.environ.get("EVALS_LOGIN", pathlib.Path.home() / ".claude/.credentials.json"))
ETC = ["ssl/certs", "ssl/openssl.cnf", "ca-certificates", "resolv.conf", "passwd", "group", "nsswitch.conf", "hosts", "alternatives", "ld.so.cache", "ld.so.conf", "ld.so.conf.d", "localtime", "fonts"]

# with systemd the agent reaches the internet, for its model, but nothing that listens on this machine or its networks
LOCAL = "127.0.0.0/8 ::1/128 169.254.0.0/16 fe80::/10 224.0.0.0/4 ff00::/8 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 fc00::/7"
SEALED = os.geteuid() == 0 and shutil.which("systemd-run") is not None
OUTPUT, FILE = 64 << 20, 2 << 30         # most that is read of what a run prints; most it may write to one file


def rng(seed, *salt):
    """Seeds are mixed with a secret, so knowing this code and the seed number doesn't give away an instance."""
    secret = os.environ.get("EVALS_SECRET") or ((ROOT / "SECRET").read_text().strip() if (ROOT / "SECRET").exists() else "public")
    return random.Random(f"{secret}:{seed}:" + ":".join(map(str, salt)))


def own_addresses():
    """This machine's addresses: what listens on all of them would answer there too."""
    r = subprocess.run(["ip", "-o", "addr"], capture_output=True, text=True).stdout
    return " ".join(sorted(set(re.findall(r"\binet6? ([0-9a-f.:]+)", r))))


def resolver():
    """Public name servers, as the local one is out of reach with everything else that is local."""
    f = ROOT / ".cache/resolv.conf"; f.parent.mkdir(exist_ok=True); f.write_text("nameserver 1.1.1.1\nnameserver 8.8.8.8\n"); return f


def sandbox_args(ws, *, home=None, net=False, binds=(), env=None, mem="6G", cpu="200%", life=7200):
    """The start of a command line that runs in /work with only the workspace writable. Nothing of this suite, the host's homes or docker is visible.
    It runs as an ordinary user without capabilities: as root it could mount the host's disk and read the answers."""
    a = ["systemd-run", "--scope", "--quiet", "-p", f"MemoryMax={mem}", "-p", f"CPUQuota={cpu}", "-p", "CPUWeight=20", "-p", f"RuntimeMaxSec={life}", "-p", f"IPAddressDeny={LOCAL} {own_addresses()}"] if os.geteuid() == 0 and shutil.which("systemd-run") else []
    a += ["bwrap", "--die-with-parent", "--unshare-user", "--uid", "1000", "--gid", "1000", "--cap-drop", "ALL", "--new-session", "--unshare-pid", "--unshare-ipc", "--clearenv",
         "--ro-bind", "/usr", "/usr", "--symlink", "usr/bin", "/bin", "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64", "--symlink", "usr/sbin", "/sbin",
         "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--tmpfs", "/home", "--dir", "/etc"]
    for e in ETC:
        p = pathlib.Path("/etc") / e
        if e == "resolv.conf" and SEALED: a += ["--ro-bind", str(resolver()), str(p)]
        elif p.exists(): a += ["--ro-bind", str(p.resolve()), str(p)]
    if not net:
        a += ["--unshare-net"]
    a += ["--bind", str(home), "/home/agent"] if home else ["--dir", "/home/agent"]
    for src, dst in binds:
        a += ["--ro-bind", str(src), dst]
    a += ["--bind", str(ws), "/work", "--chdir", "/work"]
    e = {"PATH": "/opt/bin:/usr/local/bin:/usr/bin:/bin", "HOME": "/home/agent", "LANG": "C.UTF-8", "TERM": "dumb", **(env or {})}
    for k, v in e.items():
        a += ["--setenv", k, v]
    return a


def sandbox(ws, cmd, *, stdin=None, timeout=600, **how):
    a, t = sandbox_args(ws, life=int(timeout) + 60, **how), time.time()
    with tempfile.TemporaryFile() as o, tempfile.TemporaryFile() as e:
        # bwrap says on its own channel that it started, and which process is the sandbox's first
        said, tell = os.pipe(); k = a.index("bwrap") + 1
        p = subprocess.Popen(["prlimit", f"--fsize={FILE}", *a[:k], "--json-status-fd", str(tell), *a[k:], *cmd], stdin=subprocess.PIPE, stdout=o, stderr=e, pass_fds=(tell,))
        os.close(tell)
        said = open(said); first = said.readline(); first = json.loads(first)["child-pid"] if first else None
        try: pid = os.pidfd_open(first) if first else None
        except ProcessLookupError: pid = -1                      # it has come and gone, and all of the sandbox with it
        if not first: said.close(); p.kill(); p.wait(); e.seek(0); raise RuntimeError(f"the sandbox didn't start: {e.read(300).decode(errors='replace')}")
        try:
            p.communicate((stdin or "").encode(), timeout=timeout); late = False
        except subprocess.TimeoutExpired:
            late = True
        if pid >= 0:                                             # its first process counts as gone only when every other one is, and bwrap may return before that
            try: signal.pidfd_send_signal(pid, signal.SIGKILL)
            except ProcessLookupError: pass
            if not select.select([pid], [], [], 60)[0]: raise RuntimeError("the sandbox didn't stop, so its files can't be trusted")
            os.close(pid)
        p.wait(60); said.close(); tidy(ws)
        secs = time.time() - t; o.seek(0); e.seek(0)
        return {"code": None if late else p.returncode, "out": o.read(OUTPUT).decode(errors="replace"), "err": e.read(OUTPUT).decode(errors="replace"), "secs": secs, "timeout": late}


def tidy(ws):
    """Removes links that lead out of the workspace, and pipes, sockets and devices. The graders read these files from outside,
    where a link to ../priv/answer.json would be a perfect answer. Any error ends the run: nothing may pass unseen."""
    top, links = os.path.realpath(ws), []

    def look(folder):
        os.chmod(folder, stat.S_IMODE(os.lstat(folder).st_mode) | 0o700)
        for n in os.listdir(folder):
            p = os.path.join(folder, n); mode = os.lstat(p).st_mode
            if stat.S_ISDIR(mode): look(p)
            elif stat.S_ISLNK(mode): links.append(p)
            elif not stat.S_ISREG(mode): os.unlink(p)
    look(top)                                                # every folder is open before the first link is judged
    for p in links:
        to = os.readlink(p)
        if to == "/work" or to.startswith("/work/"):         # let it mean the same from outside
            os.unlink(p); os.symlink(os.path.relpath(top + to[5:], os.path.dirname(p)), p)
    for p in links:
        try: real = os.path.realpath(p, strict=True) + os.sep
        except OSError: real = ""
        if not real.startswith(top + os.sep): os.unlink(p)


def dump(path, obj):
    path = pathlib.Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(obj if isinstance(obj, str) else json.dumps(obj, indent=1))


def load(path, default=None):
    try:
        return json.loads(pathlib.Path(path).read_text())
    except (OSError, ValueError):
        return default


def copy_into(src, dst):
    shutil.copytree(src, dst, dirs_exist_ok=True)


def login(folder, need=900):
    """What to bind into the sandbox to sign in: a copy with the access token but no refresh token, so it can never sign you out.
    It stays outside the folders the agent can write to."""
    c = json.loads(LOGIN.read_text())
    o = c.get("claudeAiOauth", c)
    left = o.get("expiresAt", 0) / 1000 - time.time()
    if left < need:
        sys.exit(f"sign-in token has {left / 60:.0f} min left and this needs {need / 60:.0f}: run any claude command so it renews")
    o["refreshToken"] = ""
    f = pathlib.Path(folder) / "login.json"
    f.touch(0o600); f.write_text(json.dumps({"claudeAiOauth": o}))
    return f, "/home/agent/.claude/.credentials.json"


def new_home(home):
    """Written once, before the agent has been there."""
    (pathlib.Path(home) / ".claude").mkdir(parents=True, exist_ok=True)
    dump(pathlib.Path(home) / ".claude.json", {"hasCompletedOnboarding": True, "projects": {"/work": {"hasTrustDialogAccepted": True}}})

