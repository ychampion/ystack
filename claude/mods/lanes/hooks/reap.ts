import type { EngineInterface } from 'claude-code'

import { findSh } from './shell.ts'

// When the session ends, stop the servers it left running. Claude Code stops its own background tasks; one started
// with `&` or nohup lives on without a parent. What still ties it to the session is its environment:
// every command Claude runs, and all it starts, carries CLAUDE_CODE_SESSION_ID.

/**
 * Stops processes that carry one of the ids and listen on a port. Kept: agents (their own sessions' business),
 * databases (they may hold data) and ssh. Runs detached, so the session's end doesn't wait for it.
 */
export const SCRIPT = `
ids="$1"
listening=" $(
  if command -v netstat.exe >/dev/null 2>&1; then netstat.exe -ano | tr -d '\\r' | awk '/LISTENING/ {print $NF}'
  elif command -v lsof >/dev/null 2>&1; then lsof -nP -iTCP -sTCP:LISTEN -t
  else ss -ltnpH | grep -o 'pid=[0-9]*' | cut -d= -f2
  fi | sort -u | tr '\\n' ' ') "
for id in $ids; do
  if [ -r /proc/self/environ ]; then grep -lzx "CLAUDE_CODE_SESSION_ID=$id" /proc/[0-9]*/environ 2>/dev/null | cut -d/ -f3
  else ps eww -ax -o pid=,command= | grep -F "CLAUDE_CODE_SESSION_ID=$id" | awk '{print $1}'
  fi
done | while read -r p; do
  w="$p"; [ -r "/proc/$p/winpid" ] && w=$(cat "/proc/$p/winpid")
  case "$listening" in *" $w "*) ;; *) continue ;; esac
  if [ -r "/proc/$p/cmdline" ]; then c=$(tr '\\0' ' ' < "/proc/$p/cmdline"); else c=$(ps -o command= -p "$p"); fi
  case "$(printf %s "$c" | cut -c1-300 | tr A-Z a-z)" in
    *claude*|*codex*|*gemini*|*postgres*|*mysqld*|*mariadbd*|*mongod*|*redis-server*|*docker*|*sshd*|"ssh "*) continue ;;
  esac
  if [ "$w" != "$p" ] || [ -r "/proc/$p/winpid" ]; then taskkill.exe //PID "$w" //T //F; else kill "$p"; fi
done
`

let ids: string[] = []

/** Call as the session ends. After /clear or a resume the person is still there, so their servers stay until the real end. */
export async function reap($: EngineInterface, sessionId: string, isLast: boolean): Promise<void> {
  // An id ends up in a shell line: only what an id looks like.
  if (/^[\w-]{8,64}$/.test(sessionId) && !ids.includes(sessionId)) ids.push(sessionId)
  if (!isLast || ids.length === 0) return
  const s = await findSh($)
  if (!s) return
  const list = ids.join(' ')
  ids = []
  await $.process.run([s.sh, '-c', '(sh -c "$1" reap "$2" >/dev/null 2>&1 </dev/null &)', 'reap', SCRIPT, list], { timeoutMs: 1200 })
}
