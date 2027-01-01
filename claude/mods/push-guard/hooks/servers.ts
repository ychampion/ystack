import type { EngineInterface, Register } from 'claude-code'

import { invocations, progName, type Invocation, type Shell } from './parse.ts'

// Dev servers other machines can reach. A dev server trusts whoever talks to it: some run code for them.
// Claude often adds --host out of habit; this asks once for the localhost form unless the person wanted it.

/** Programs that serve while developing. */
const SERVERS = new Set(['vite', 'next', 'astro', 'nuxt', 'nuxi', 'webpack', 'webpack-dev-server', 'ng', 'remix', 'svelte-kit', 'gatsby', 'parcel', 'storybook', 'expo', 'wrangler', 'http-server', 'serve', 'live-server', 'uvicorn', 'gunicorn', 'hypercorn', 'flask', 'fastapi', 'streamlit', 'gradio', 'jupyter', 'jupyter-lab', 'php', 'rails', 'puma', 'hugo', 'jekyll', 'mkdocs', 'ollama'])
const RUNNERS = new Set(['npx', 'bunx', 'pnpx', 'uvx'])
const MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun', 'deno', 'uv', 'poetry', 'pipenv', 'bundle', 'pdm'])
const SCRIPT = /^(dev|start|serve|preview|storybook|web|docs)([:_-]|$)/i
/** Words that aren't a server: building, or only asking. */
const NOT_SERVING = new Set(['build', 'install', 'add', 'test', 'lint', 'check', 'generate', 'create', 'init', 'deploy', 'pull', 'list', '--help', '--version', '-h', '-v', 'info', 'telemetry', 'watch', 'typegen', 'upgrade', 'export'])

/**
 * Servers that listen on every address unless told otherwise, by their own docs or source, with the flag that keeps
 * them on this machine. (Vite, Astro, Nuxt, Django, Flask, uvicorn and most others stay local by themselves.)
 */
const OPEN_BY_DEFAULT = new Map([
  ['http.server', '--bind 127.0.0.1'],
  ['http-server', '-a 127.0.0.1'],
  ['live-server', '--host=127.0.0.1'],
  ['next', '-H 127.0.0.1'],
  ['parcel', '--host 127.0.0.1'],
  ['serve', '-l tcp://127.0.0.1:3000'],
])
/** These take a folder where others take a subcommand, so `serve build` serves. */
const NO_SUBCOMMANDS = new Set(['serve', 'http-server', 'live-server', 'http.server'])
const LOOPBACK = /^(tcp:\/\/)?\[?(127\.\d+\.\d+\.\d+|localhost|::1)\]?(:|$)/i

const ANY = /^(0\.0\.0\.0|\[?::\]?|\*)(:\d+)?$/
const HOST_FLAG = /^(--host|--hostname|--bind|--bind-all|--ip|--address|--server\.address|--listen|-H|-b|-a|-S|-l)$/

/** The server a command starts, past `npx`, `npm run` and `python -m`; undefined when it starts none. */
function serverOf(v: Invocation): { name: string; args: string[] } | undefined {
  let { prog, args } = v
  if (RUNNERS.has(prog)) {
    const at = args.findIndex(a => !a.startsWith('-'))
    if (at < 0) return undefined
    prog = progName((args[at] as string).replace(/(.)@[^/]*$/, '$1'))
    args = args.slice(at + 1)
  } else if (MANAGERS.has(prog)) {
    const words = args.map((a, i) => ({ a, i })).filter(x => !x.a.startsWith('-') && !['run', 'exec', 'x', 'dlx'].includes(x.a))
    const first = words[0]
    if (!first) return undefined
    if (SCRIPT.test(first.a)) return { name: `${prog} run ${first.a}`, args: args.slice(first.i + 1) }
    prog = progName(first.a)
    args = args.slice(first.i + 1)
  }
  if (/^python[\d.]*$|^py$/.test(prog)) {
    const m = args.indexOf('-m')
    if (m >= 0) return args[m + 1] === 'http.server' || SERVERS.has(args[m + 1] ?? '') ? { name: args[m + 1] as string, args: args.slice(m + 2) } : undefined
    return /(^|[\\/])manage\.py$/.test(args[0] ?? '') && args[1] === 'runserver' ? { name: 'runserver', args: args.slice(2) } : undefined
  }
  if (prog === 'node' && /node_modules[\\/]/.test(args[0] ?? '')) {
    prog = progName((args[0] as string).replace(/\.[cm]?js$/, ''))
    args = args.slice(1)
  }
  const first = args[0] ?? ''
  const isOther = NOT_SERVING.has(first) && (first.startsWith('-') || !NO_SUBCOMMANDS.has(prog))
  return SERVERS.has(prog) && !isOther ? { name: prog, args } : undefined
}

/** Without the text a command writes to a file (heredocs, here-strings): lines of it can look like commands. */
const withoutText = (command: string) =>
  command.replace(/<<-?[ \t]*(['"]?)([\w.-]+)\1([^\n]*)\n(?:[\s\S]*?\n)??[ \t]*\2(?=\s|$)/g, '$3').replace(/@(['"])[ \t]*\r?\n[\s\S]*?\r?\n\1@/g, "''")

/** The name of a server this command opens to other machines, or undefined. */
export function openServer(written: string, shell: Shell): string | undefined {
  const command = withoutText(written)
  const isEnvOpen = /(^|[\s;&(])(\$env:)?(HOST|HOSTNAME|BIND|FLASK_RUN_HOST|OLLAMA_HOST)\s*=\s*["']?(0\.0\.0\.0|::)(?=["':\s;]|$)/.test(command)
  for (const v of invocations(command, shell)) {
    const s = serverOf(v)
    if (!s) continue
    const isOpen = s.args.some((a, i) => {
      const eq = /^(--[\w.-]+)=(.*)$/.exec(a)
      if (eq) return HOST_FLAG.test(eq[1] as string) && (ANY.test(eq[2] as string) || eq[2] === 'true' || eq[2] === '')
      if (HOST_FLAG.test(a) && ANY.test(s.args[i + 1] ?? '')) return true
      // Vite's form: --host with nothing after it means every address.
      if (a === '--host') return s.args[i + 1] === undefined || (s.args[i + 1] as string).startsWith('-') || s.args[i + 1] === 'true'
      return ANY.test(a) && a !== '*' && !HOST_FLAG.test(s.args[i - 1] ?? '') && (s.name === 'runserver' || a.includes(':'))
    })
    const isDefaultOpen = OPEN_BY_DEFAULT.has(s.name) && !s.args.some((a, i) => {
      const eq = /^(--[\w.-]+)=(.*)$/.exec(a)
      return eq ? HOST_FLAG.test(eq[1] as string) && LOOPBACK.test(eq[2] as string) : HOST_FLAG.test(s.args[i - 1] ?? '') && LOOPBACK.test(a)
    })
    if (isOpen || isEnvOpen || isDefaultOpen) return s.name
  }
  return undefined
}

/** The same command for this machine only. */
export function localForm(command: string, name: string): string {
  const local = command
    .replace(/(^|[^\d.])0\.0\.0\.0(?![\d.])/g, '$1127.0.0.1')
    .replace(/(--host(?:name)?|--bind|--address|-H|-b)([ =])["']?(?:\[?::\]?|\*|true)["']?(?=\s|$|["';&|])/g, '$1$2127.0.0.1')
    .replace(/\s+--host(?==?\s*(?:$|[;&|)]|["'](?![\w[.:$])|\s-))=?/gm, '')
  const flag = OPEN_BY_DEFAULT.get(name)
  if (local !== command || flag === undefined) return local
  // `serve` takes port and address in one word.
  if (name === 'serve' && /\s(-l|-p|--listen)[ =]\d+/.test(command)) return command.replace(/\s(?:-l|-p|--listen)[ =](\d+)/, ' -l tcp://127.0.0.1:$1')
  const word = name === 'next' ? 'next(?:\\s+(?:dev|start))?' : name === 'http.server' ? 'http\\.server' : name
  return command.replace(new RegExp(`(^|[\\s/\\\\])(${word}(?:\\.cmd|\\.js|@[^\\s]+)?)(?=\\s|$|[;&|)])`), (_m, a: string, b: string) => `${a}${b} ${flag}`)
}

/** The person speaks of reaching it from elsewhere: then it is wanted. */
const WANTED = /0\.0\.0\.0|--host\b|\b(lan|wi-?fi|local network|my network|same network|phone|tablet|ipad|iphone|android|mobile device|other (device|computer|machine)s?|another (device|computer|machine)|from outside|tailscale|tailnet|ngrok|tunnel|expose[sd]?|externally|publicly|remotely|vps|codespaces?|dev ?container|wsl)\b/i

/** Set where the work runs in a container, a cloud machine, WSL or over SSH: localhost there is no use to the person. */
function elsewhereVars($: EngineInterface): Promise<unknown>[] {
  return [
    // Claude Code wants each name written out.
    $.env.get('CODESPACES'),
    $.env.get('REMOTE_CONTAINERS'),
    $.env.get('DEVCONTAINER'),
    $.env.get('GITPOD_WORKSPACE_ID'),
    $.env.get('CLAUDE_CODE_REMOTE'),
    $.env.get('KUBERNETES_SERVICE_HOST'),
    $.env.get('container'),
    $.env.get('WSL_DISTRO_NAME'),
    $.env.get('SSH_CONNECTION'),
    $.env.get('SSH_TTY'),
  ]
}
const CONTAINER_FILES = ['/.dockerenv', '/run/.containerenv']

/** Whether this machine is one the person reaches from another. What can't be read counts as no. */
export async function isElsewhere(vars: Promise<unknown>[], exists: (path: string) => Promise<unknown>): Promise<boolean> {
  const values = await Promise.all(vars.map(v => v.catch(() => undefined)))
  if (values.some(v => typeof v === 'string' && !/^(|0|false|no)$/i.test(v))) return true
  return (await Promise.all(CONTAINER_FILES.map(f => exists(f).catch(() => false)))).includes(true)
}

const VITE =
  'This matters more for Vite: an exposed dev server lets others run code on this machine (CVE-2026-140097, critical) before versions 8.3.7, 8.2.5, 8.1.7, 7.3.8 and 6.4.6.'

// This session's, cleared by resetServers at its start.
let isWanted = false
const told = new Set<string>()

export function resetServers() {
  isWanted = false
  told.clear()
}

/** Notes when the person speaks of reaching a server from elsewhere. */
export function registerWanted(on: Parameters<Register>[0]) {
  on('prompt.submit', ($, e, next) => {
    if (WANTED.test(e.text)) isWanted = true
    return next(e)
  }).catch(($, e, next) => next(e))
}

/**
 * What to say about a command that opens a server to the network, once per server: a second try means Claude has a
 * reason, and the command runs. `isWarnOnly` is push-guard's warn mode, where it is a note for after the command.
 * Never throws: push-guard's own hook calls it, and a fault here must not touch the checks on keys and pushes.
 */
export async function openServerText($: EngineInterface, command: string, shell: Shell, isWarnOnly: boolean): Promise<string | undefined> {
  try {
    const name = isWanted ? undefined : openServer(command, shell)
    if (name === undefined || told.has(name)) return undefined
    if (await isElsewhere(elsewhereVars($), f => $.fs.exists(f))) return undefined
    told.add(name)
    if (isWarnOnly) return `push-guard: this started ${name} for every machine on the network, and nobody asked for that. Tell the user it is open, or restart it bound to 127.0.0.1.`
    const local = localForm(command, name)
    return [
      `push-guard: this starts ${name} for every machine on the network, and nobody asked for that. For this machine only:`,
      local === command ? 'the same command, bound to 127.0.0.1 instead of every address' : local,
      ...(name === 'vite' || /\bvite\b|--host\b/.test(command) ? [VITE] : []),
      'If other machines have to reach it (a container, a phone, a remote box), run your command again as it was: each server is stopped only once, so it goes through. Tell the user it is open.',
      'The user can turn this check off in /config: `devServer` under push-guard.',
    ].join('\n\n')
  } catch {
    return undefined
  }
}

type Listener = { address: string; port: number; pid: number }
type Proc = { pid: number; parent: number; command: string }

const AGENT = /(^|[\\/\s"])(claude|codex|gemini|agy|opencode|cursor-agent)(\.exe|\.cmd|\.js|\.mjs)?(["\s]|$)|@anthropic-ai[\\/]claude-code|@openai[\\/]codex/i
const isOutside = (a: string) => !/^(127\.|\[?::1\]?$|localhost$|\[?::ffff:127\.)/i.test(a)

/** `address|port|pid` and `pid|parent|command` lines, a blank line between them. */
const WINDOWS = `$ErrorActionPreference='SilentlyContinue'; Get-NetTCPConnection -State Listen | ForEach-Object { "$($_.LocalAddress)|$($_.LocalPort)|$($_.OwningProcess)" }; ''; Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId)|$($_.ParentProcessId)|$($_.CommandLine)" }`

export function parseListeners(text: string): Listener[] {
  const out = new Map<string, Listener>()
  for (const line of text.split(/\r?\n/)) {
    const m = /^(.+)\|(\d+)\|(\d+)$/.exec(line.trim())
    if (m) out.set(`${m[1]}|${m[2]}|${m[3]}`, { address: m[1] as string, port: Number(m[2]), pid: Number(m[3]) })
  }
  return [...out.values()]
}

/** `lsof -F pn`: a `p<pid>` line, then an `n<address>:<port>` line for each socket of it. */
export function parseLsof(text: string): string {
  let pid = ''
  const out: string[] = []
  for (const line of text.split('\n')) {
    if (line.startsWith('p')) pid = line.slice(1)
    const m = /^n(.*):(\d+)$/.exec(line)
    if (m) out.push(`${m[1]}|${m[2]}|${pid}`)
  }
  return out.join('\n')
}

/** Listeners other machines can reach whose process, or one above it, is an agent. */
export function agentServers(listeners: Listener[], procs: Proc[]): (Listener & { command: string })[] {
  const by = new Map(procs.map(p => [p.pid, p]))
  // Often one server listens on 0.0.0.0 and on ::, which is one line in the list.
  const open = new Map(listeners.filter(l => isOutside(l.address)).map(l => [`${l.port}|${l.pid}`, l]))
  return [...open.values()]
    .flatMap(l => {
      const own = by.get(l.pid)
      let p = own
      for (let i = 0; p && i < 30; i++) {
        // Only a parent counts: the agent's own ports aren't servers it started.
        if (p !== own && AGENT.test(p.command)) return [{ ...l, command: own?.command ?? '' }]
        p = p.parent === p.pid ? undefined : by.get(p.parent)
      }
      return []
    })
    .sort((a, b) => a.port - b.port)
}

/** The program and its script by name. Never another word: an argument can be a password. */
export function programOf(command: string): string {
  const words = [...command.matchAll(/"([^"]*)"|(\S+)/g)].map(m => m[1] ?? m[2] ?? '')
  const base = (w: string) => w.split(/[\\/]/).pop() ?? w
  const [prog = '', first = '', second = ''] = words
  const script = first === '-m' && /^[\w.]+$/.test(second) ? second : /^[^=]+\.([cm]?[jt]sx?|py|rb|php)$/.test(first) && !first.startsWith('-') ? base(first) : ''
  return [prog.includes('=') ? 'a program' : base(prog), script].filter(Boolean).join(' ')
}

export async function serversText($: EngineInterface): Promise<string> {
  const run = async (argv: string[]) => (await $.process.run(argv, { timeoutMs: 20_000 })).stdout
  const isWindows = (await $.env.get('OS')) === 'Windows_NT'
  let ports: string
  let table: string
  try {
    if (isWindows) {
      const [a = '', ...b] = (await run(['powershell.exe', '-NoProfile', '-NonInteractive', '-Command', WINDOWS])).split(/\r?\n\r?\n/)
      ports = a
      table = b.join('\n')
    } else {
      ports = parseLsof(await run(['lsof', '-nP', '-iTCP', '-sTCP:LISTEN', '-Fpn']))
      table = (await run(['ps', '-axo', 'pid=,ppid=,command='])).replace(/^\s*(\d+)\s+(\d+)\s+/gm, '$1|$2|')
    }
  } catch {
    return `push-guard couldn't list the open ports (${isWindows ? 'PowerShell' : 'lsof and ps'} needed).`
  }
  const procs = table.split(/\r?\n/).flatMap(l => {
    const m = /^(\d+)\|(\d+)\|(.*)$/.exec(l)
    return m ? [{ pid: Number(m[1]), parent: Number(m[2]), command: m[3] as string }] : []
  })
  const open = agentServers(parseListeners(ports), procs)
  if (open.length === 0) return 'No server started by an agent can be reached from other machines. (One whose agent has ended can no longer be told apart, so it is not listed.)'
  return [
    'Started by an agent and open to other machines (a firewall may still block them):',
    ...open.map(s => `- port ${s.port}, process ${s.pid}: ${programOf(s.command)}`),
    'Restart one bound to 127.0.0.1 to close it, or stop its process.',
  ].join('\n')
}
