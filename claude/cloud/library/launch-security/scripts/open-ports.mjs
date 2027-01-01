#!/usr/bin/env node
// Lists what other machines can try to connect to on this computer, worst first, with the way to close each.
// It only looks: nothing is stopped or changed. macOS, Linux and Windows, Node 18+, no dependencies.
//
//   node open-ports.mjs [--json]
//
// Exit code: 0 nothing that should be closed, 1 something that should, 2 the ports could not be listed.
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const exec = promisify(execFile)
/** The output of a command, or undefined when it is missing, refused or fails. */
const out = async (cmd, ...args) => exec(cmd, args, { timeout: 20_000, maxBuffer: 1 << 26 }).then(r => r.stdout, () => undefined)

/** Ports whose service gives away data or control to whoever connects. */
const CLOSE = {
  2375: 'Docker control, no password: full control of this machine', 2379: 'etcd', 3306: 'MySQL', 5432: 'PostgreSQL', 5984: 'CouchDB', 6379: 'Redis',
  8086: 'InfluxDB', 8123: 'ClickHouse', 8888: 'Jupyter: runs code', 9092: 'Kafka', 9200: 'Elasticsearch', 9222: 'Chrome remote control', 9229: 'Node debugger: runs code',
  10250: 'Kubernetes node control', 11211: 'Memcached', 11434: 'Ollama', 15672: 'RabbitMQ admin', 27017: 'MongoDB', 1433: 'SQL Server', 6333: 'Qdrant',
}
/** Remote access and file sharing built into the system. */
const ACCESS = { 22: 'SSH', 139: 'file sharing', 445: 'file sharing', 548: 'file sharing', 3283: 'Remote Management', 3389: 'Remote Desktop', 5900: 'Screen Sharing (VNC)', 5985: 'Windows remote management', 23: 'Telnet: never safe' }
const RUNTIME = /^(node|bun|deno|python[\d.]*|ruby|php|java|uvicorn|gunicorn|next-server|vite|air|go|dotnet|beam\.smp)(\.exe)?\b/i

export const isLocal = a => /%lo0?$/.test(a) || /^(127\.|\[?::1\]?$|localhost$|\[?::ffff:127\.)/i.test(a.replace(/%.*$/, ''))

/** `ss -H -tlnp`, or the same without a process name when it belongs to someone else. */
export function parseSs(text) {
  return text.split('\n').flatMap(l => {
    const m = /^\S+\s+\d+\s+\d+\s+(\S+):(\d+)\s+\S+\s*(.*)$/.exec(l.trim())
    return m ? [{ address: m[1], port: Number(m[2]), program: /\(\("([^"]+)"/.exec(m[3])?.[1] ?? '' }] : []
  })
}

/** `lsof -nP -iTCP -sTCP:LISTEN -Fcn`: a `c` line with the program, then an `n` line for each socket. */
export function parseLsof(text) {
  let program = ''
  return text.split('\n').flatMap(l => {
    if (l.startsWith('c')) program = l.slice(1)
    const m = /^n(.*):(\d+)$/.exec(l)
    return m ? [{ address: m[1], port: Number(m[2]), program }] : []
  })
}

/** macOS `netstat -an -p tcp`: every listener, also those of the system that lsof shows only to root. */
export function parseNetstat(text) {
  return text.split('\n').flatMap(l => {
    const m = /^tcp\S*\s+\d+\s+\d+\s+(\S+)\.(\d+)\s+\S+\s+LISTEN/.exec(l.trim())
    return m ? [{ address: m[1], port: Number(m[2]), program: '' }] : []
  })
}

/** /proc/net/tcp and tcp6: state 0A is listening. Present on any Linux, with no tools installed. */
export function parseProc(text) {
  return text.split('\n').flatMap(l => {
    const m = /^\s*\d+:\s+([0-9A-F]+):([0-9A-F]{4})\s+\S+\s+0A\s/i.exec(l)
    if (!m) return []
    const bytes = m[1].match(/../g).map(h => parseInt(h, 16))
    // Each 4-byte word is stored back to front.
    const addr = []
    for (let i = 0; i < bytes.length; i += 4) addr.push(...bytes.slice(i, i + 4).reverse())
    const v4 = addr.slice(-4).join('.')
    const isMapped = addr.length === 16 && addr.slice(0, 10).every(b => b === 0) && addr[10] === 255
    const address = addr.length === 4 ? v4 : isMapped ? `::ffff:${v4}` : addr.every(b => b === 0) ? '::' : addr.slice(0, 15).every(b => b === 0) && addr[15] === 1 ? '::1' : 'an IPv6 address'
    return [{ address, port: parseInt(m[2], 16), program: '' }]
  })
}

/** `docker ps --format "{{.Names}}|{{.Ports}}"`: published ports, as `name`, `port` on this machine and `inner` port. */
export function parseDocker(text) {
  return text.split('\n').flatMap(l => {
    const at = l.indexOf('|')
    if (at < 0) return []
    return [...l.slice(at + 1).matchAll(/(\S+):(\d+)(?:-\d+)?->(\d+)(?:-\d+)?\/tcp/g)].map(m => ({ name: l.slice(0, at), address: m[1], port: Number(m[2]), inner: Number(m[3]) }))
  })
}

/** What to do about each listener other machines can reach. `platform` as in process.platform. */
export function judge(listeners, containers = [], platform = process.platform) {
  const isLaptop = platform !== 'linux'
  const byPort = new Map()
  for (const l of listeners) {
    if (isLocal(l.address)) continue
    const before = byPort.get(l.port)
    byPort.set(l.port, { port: l.port, program: before?.program || l.program, addresses: [...new Set([...(before?.addresses ?? []), l.address])] })
  }
  for (const c of containers) if (!isLocal(c.address)) byPort.set(c.port, { ...(byPort.get(c.port) ?? { port: c.port, addresses: [c.address] }), program: `container ${c.name}`, container: c })
  const rank = { close: 0, limit: 1, check: 2, fine: 3 }
  return [...byPort.values()].map(l => {
    const known = CLOSE[l.port] ?? CLOSE[l.container?.inner]
    if (known && l.container) return { ...l, what: known, verdict: 'close', fix: `publish it as 127.0.0.1:${l.port}:${l.container.inner}. A host firewall such as ufw does not cover published Docker ports` }
    if (known) return { ...l, what: known, verdict: 'close', fix: 'bind it to 127.0.0.1 in its own settings, then restart it' }
    if (l.port === 22 && !isLaptop) return { ...l, what: 'SSH', verdict: 'limit', fix: 'keys only (PasswordAuthentication no), and allow only your addresses or a private network if you can' }
    if (ACCESS[l.port]) return { ...l, what: ACCESS[l.port], verdict: 'close', fix: platform === 'darwin' ? 'turn it off in System Settings > General > Sharing' : platform === 'win32' ? 'turn it off in Settings, or block it on networks marked Public' : 'stop the service, or allow it only from a private network' }
    if ((l.port === 80 || l.port === 443) && !isLaptop) return { ...l, what: 'web server', verdict: 'fine', fix: '' }
    if (l.container) return { ...l, what: 'a published container port', verdict: 'check', fix: `if only this machine needs it, publish it as 127.0.0.1:${l.port}:${l.container.inner}. ufw does not cover it` }
    if (RUNTIME.test(l.program)) return { ...l, what: 'a development or app server', verdict: isLaptop ? 'close' : 'check', fix: isLaptop ? 'start it with its host set to 127.0.0.1' : 'bind it to 127.0.0.1 and let the web server pass requests to it' }
    return { ...l, what: l.program ? '' : 'program unknown, sudo may name it', verdict: 'check', fix: 'find out what it is; if nothing outside needs it, stop it or bind it to 127.0.0.1' }
  }).sort((a, b) => rank[a.verdict] - rank[b.verdict] || a.port - b.port)
}

async function listen() {
  if (process.platform === 'win32') {
    const t = await out('powershell.exe', '-NoProfile', '-NonInteractive', '-Command', "$n=@{}; Get-Process | ForEach-Object { $n[[int]$_.Id]=$_.ProcessName }; Get-NetTCPConnection -State Listen | ForEach-Object { \"$($_.LocalAddress)|$($_.LocalPort)|$($n[[int]$_.OwningProcess])\" }")
    return t?.split(/\r?\n/).flatMap(l => (/^.+\|\d+\|/.test(l) ? [{ address: l.split('|')[0], port: Number(l.split('|')[1]), program: l.split('|')[2] }] : []))
  }
  if (process.platform === 'linux') {
    const t = await out('ss', '-H', '-tlnp')
    if (t !== undefined) return parseSs(t)
    const read = f => { try { return fs.readFileSync(f, 'utf8') } catch { return undefined } }
    const files = [read('/proc/net/tcp'), read('/proc/net/tcp6')]
    if (files[0] === undefined) return undefined
    // lsof adds the names where it is installed.
    const names = new Map(parseLsof((await out('lsof', '-nP', '-iTCP', '-sTCP:LISTEN', '-Fcn')) ?? '').map(l => [l.port, l.program]))
    return files.flatMap(t => parseProc(t ?? '')).map(l => ({ ...l, program: names.get(l.port) ?? '' }))
  }
  const all = await out('netstat', '-an', '-p', 'tcp')
  if (all === undefined) return undefined
  const names = new Map(parseLsof((await out('lsof', '-nP', '-iTCP', '-sTCP:LISTEN', '-Fcn')) ?? '').map(l => [l.port, l.program]))
  return parseNetstat(all).map(l => ({ ...l, program: names.get(l.port) ?? '' }))
}

/** The firewall in one line, or that it could not be read. */
async function firewall() {
  if (process.platform === 'darwin') {
    const t = await out('/usr/libexec/ApplicationFirewall/socketfilterfw', '--getglobalstate', '--getblockall', '--getstealthmode')
    return t ? t.trim().split('\n').map(l => l.trim()).join(' ') : 'could not be read; see System Settings > Network > Firewall'
  }
  if (process.platform === 'win32') {
    const t = await out('powershell.exe', '-NoProfile', '-NonInteractive', '-Command', "(Get-NetFirewallProfile | ForEach-Object { \"$($_.Name): $(if ($_.Enabled) {'on'} else {'OFF'})\" }) -join ', '; (Get-NetConnectionProfile | ForEach-Object { \"$($_.Name) is marked $($_.NetworkCategory)\" }) -join ', '")
    return t ? t.trim().split(/\r?\n/).join('; ') : 'could not be read; see Windows Security > Firewall & network protection'
  }
  const ufw = await out('ufw', 'status')
  if (ufw) return `ufw ${ufw.split('\n')[0].toLowerCase()}`
  const fd = await out('firewall-cmd', '--state')
  if (fd) return `firewalld ${fd.trim()}`
  return 'ufw and firewalld not found, or this needs sudo. A cloud provider has its own rules on top'
}

export function report(rows, wall) {
  const word = { close: 'CLOSE', limit: 'LIMIT', check: 'check', fine: 'fine ' }
  const lines = rows.map(r => `${word[r.verdict]}  ${r.port}  ${[r.program, r.what].filter(Boolean).join(', ')}${r.fix ? `\n         ${r.fix}` : ''}`)
  return [
    rows.length === 0 ? 'Nothing on this computer listens for other machines.' : 'Other machines can try to reach these (a firewall in front may still stop them):',
    '', ...lines, ...(lines.length > 0 ? [''] : []), `Firewall: ${wall}`,
  ].join('\n')
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const found = await listen()
  if (found === undefined) {
    console.error('The open ports could not be listed. Needed: ss on Linux, netstat on macOS, PowerShell on Windows.')
    process.exitCode = 2
  } else {
    const rows = judge(found, parseDocker((await out('docker', 'ps', '--format', '{{.Names}}|{{.Ports}}')) ?? ''))
    const wall = await firewall()
    console.log(process.argv.includes('--json') ? JSON.stringify({ rows, firewall: wall }, null, 2) : report(rows, wall))
    process.exitCode = rows.some(r => r.verdict === 'close') ? 1 : 0
  }
}
