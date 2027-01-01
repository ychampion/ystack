"""ystack-guards for Hermes: push-guard and package-bouncer, run before each terminal command.

They are the scripts ystack ships for its other agents, started with Node. What a guard would ask about becomes one
of Hermes' own approvals. No Node, a crash or no answer in time lets the command through, with a line in the log.
"""

import hashlib
import json
import logging
import shutil
import subprocess
from pathlib import Path

from hermes_sdk import HookContext, Plugin
from hermes_sdk.hooks import RequestApproval, ToolBlock, ToolFinished, ToolProposed, tool

plugin = Plugin()
log = logging.getLogger(__name__)
ASK = Path(__file__).resolve().parent / "scripts" / "ask.mjs"
# Hermes blocks a call whose hook takes over 30 seconds. Give up before that: a slow registry must not stop installs.
TIMEOUT = 25
# Where each session's terminal is. It keeps its folder between calls, which `ctx.session.cwd` doesn't follow; a result
# names the folder when a command changed it.
terminals: dict[str, str] = {}


def check(command: str, cwd: str | None) -> dict:
    node = shutil.which("node")
    if node is None:
        log.warning("ystack-guards needs Node and found none on PATH; letting the command through")
        return {}
    try:
        done = subprocess.run(
            [node, str(ASK)],
            input=json.dumps({"command": command, "cwd": cwd}),
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=TIMEOUT,
        )
        return json.loads(done.stdout)
    except (OSError, subprocess.SubprocessError, ValueError) as err:
        log.warning("ystack-guards let a command through: %s", err)
        return {}


def folder(ctx: HookContext, event: ToolProposed) -> str | None:
    try:
        workspace = str(ctx.session.cwd or "")
    except RuntimeError:  # a call outside any chat
        workspace = ""
    here = terminals.get(event.session_id or "") or workspace
    workdir = event.args.get("workdir")
    if isinstance(workdir, str) and workdir:
        return str(Path(here, workdir).expanduser())
    return here or None


@plugin.on(tool.finished)
def moved(ctx: HookContext, event: ToolFinished) -> None:
    if event.tool_name != "terminal" or event.args.get("workdir"):  # a `workdir` is for one call and moves nothing
        return
    result = event.result
    if isinstance(result, str):
        try:
            result = json.loads(result)
        except ValueError:
            return
    cwd = result.get("cwd") if isinstance(result, dict) else None
    if isinstance(cwd, str) and cwd:
        terminals[event.session_id or ""] = cwd


@plugin.on(tool.before_call)
def guard(ctx: HookContext, event: ToolProposed) -> ToolBlock | RequestApproval | None:
    command = event.args.get("command")
    if event.tool_name != "terminal" or not isinstance(command, str):
        return None
    answer = check(command, folder(ctx, event))
    if answer.get("decision") == "deny":
        return ToolBlock(answer["reason"])
    if answer.get("decision") == "ask":
        # An "always" covers this command only. Without a key it would cover every later question from a guard.
        return RequestApproval(answer["reason"], rule_key="ystack:" + hashlib.sha256(command.encode()).hexdigest()[:16])
    return None
