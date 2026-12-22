"""Shared parts: seeded randomness, the sandbox the tested agent runs in, and helpers for graders."""
import json, os, pathlib, random, shutil, subprocess, sys, time

ROOT = pathlib.Path(__file__).resolve().parent
CLAUDE = os.environ.get("EVALS_CLAUDE", shutil.which("claude") or "claude")
LOGIN = pathlib.Path(os.environ.get("EVALS_LOGIN", pathlib.Path.home() / ".claude/.credentials.json"))
ETC = ["ssl", "ca-certificates", "resolv.conf", "passwd", "group", "nsswitch.conf", "hosts", "alternatives", "ld.so.cache", "ld.so.conf", "ld.so.conf.d", "localtime", "fonts"]


def rng(seed, *salt):
    """Seeds are mixed with a secret, so knowing this code and the seed number doesn't give away an instance."""
    secret = os.environ.get("EVALS_SECRET") or ((ROOT / "SECRET").read_text().strip() if (ROOT / "SECRET").exists() else "public")
    return random.Random(f"{secret}:{seed}:" + ":".join(map(str, salt)))


def sandbox_args(ws, *, home=None, net=False, binds=(), env=None, mem="6G", cpu="200%", life=7200):
    """The start of a command line that runs in /work with only the workspace writable. Nothing of this suite, the host's homes or docker is visible."""
    a = ["systemd-run", "--scope", "--quiet", "-p", f"MemoryMax={mem}", "-p", f"CPUQuota={cpu}", "-p", "CPUWeight=20", "-p", f"RuntimeMaxSec={life}"] if os.geteuid() == 0 and shutil.which("systemd-run") else []
    a += ["bwrap", "--die-with-parent", "--unshare-pid", "--unshare-ipc", "--clearenv",
         "--ro-bind", "/usr", "/usr", "--symlink", "usr/bin", "/bin", "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64", "--symlink", "usr/sbin", "/sbin",
         "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--tmpfs", "/home", "--dir", "/etc"]
    for e in ETC:
        p = pathlib.Path("/etc") / e
        if p.exists():
            a += ["--ro-bind", str(p.resolve()), str(p)]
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
    p = subprocess.Popen(a + list(cmd), stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, errors="replace")
    try:
        out, err = p.communicate(stdin, timeout=timeout)
        return {"code": p.returncode, "out": out, "err": err, "secs": time.time() - t, "timeout": False}
    except subprocess.TimeoutExpired:
        p.kill()
        out, err = p.communicate()
        return {"code": None, "out": out or "", "err": err or "", "secs": time.time() - t, "timeout": True}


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


def login(home, need=900):
    """The run gets the access token without the refresh token, so it can never sign you out."""
    c = json.loads(LOGIN.read_text())
    o = c.get("claudeAiOauth", c)
    left = o.get("expiresAt", 0) / 1000 - time.time()
    if left < need:
        sys.exit(f"sign-in token has {left / 60:.0f} min left and this needs {need / 60:.0f}: run any claude command so it renews")
    o["refreshToken"] = ""
    f = pathlib.Path(home) / ".claude/.credentials.json"
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(json.dumps({"claudeAiOauth": o}))
    f.chmod(0o600)
    dump(pathlib.Path(home) / ".claude.json", {"hasCompletedOnboarding": True, "projects": {"/work": {"hasTrustDialogAccepted": True}}})

