import { expect, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { agentServers, isElsewhere, localForm, openServer, parseListeners, parseLsof, programOf } from '../hooks/servers.ts'
import { isAutoMerge, strays } from '../hooks/stray.ts'

const OFF = { options: { devServer: false } }
const WARN = { options: { mode: 'warn' } }
const refusal = (r: { deny?: string; text?: string; isError?: true }) => r.deny ?? (r.isError ? r.text : undefined)

/** A laptop, unless `env` or `files` say otherwise. */
function shell(on: On, env: Record<string, string> = {}, files: string[] = []): string[] {
  const seen: string[] = []
  const vars: Record<string, string> = { OS: 'Windows_NT', ...env }
  on('session.cwd', async () => ({ value: 'C:/work' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', async (_, e) => ({ value: { command: e.name } }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('env.get', async (_, e) => ({ value: vars[e.name] as never }))
  on('fs.exists' as never, ((_: unknown, e: { path: string }) => ({ value: files.some(f => e.path.replaceAll('\\', '/').endsWith(f)) })) as never)
  on('tool.call', async (_, e) => {
    if (e.tool === 'Bash' || e.tool === 'PowerShell') seen.push(e.command)
    return { result: 'ok' }
  })
  return seen
}

test('servers opened to the network are recognised, and the local form is offered', () => {
  const cases: [string, string, string][] = [
    ['vite --host', 'vite', 'vite'],
    ['npx vite@8 --host 0.0.0.0 --port 5173', 'vite', 'npx vite@8 --host 127.0.0.1 --port 5173'],
    ['npx vite --host "0.0.0.0"', 'vite', 'npx vite --host "127.0.0.1"'],
    ['bash -c "npx vite --host"', 'vite', 'bash -c "npx vite"'],
    ['cd web && npm run dev -- --host &', 'npm run dev', 'cd web && npm run dev -- &'],
    ['bun run dev --host=0.0.0.0', 'bun run dev', 'bun run dev --host=127.0.0.1'],
    ['npx next dev -H 0.0.0.0', 'next', 'npx next dev -H 127.0.0.1'],
    ['HOST=0.0.0.0 npm start', 'npm run start', 'HOST=127.0.0.1 npm start'],
    ['uv run uvicorn app:app --host 0.0.0.0 --port 8000', 'uvicorn', 'uv run uvicorn app:app --host 127.0.0.1 --port 8000'],
    ['python manage.py runserver 0.0.0.0:8000', 'runserver', 'python manage.py runserver 127.0.0.1:8000'],
    ['python3 -m http.server 8080 --bind 0.0.0.0', 'http.server', 'python3 -m http.server 8080 --bind 127.0.0.1'],
    ['php -S 0.0.0.0:8080', 'php', 'php -S 127.0.0.1:8080'],
    // open unless told otherwise
    ['python3 -m http.server 8080', 'http.server', 'python3 -m http.server --bind 127.0.0.1 8080'],
    ['npx http-server@14 dist -p 80', 'http-server', 'npx http-server@14 -a 127.0.0.1 dist -p 80'],
    ['live-server', 'live-server', 'live-server --host=127.0.0.1'],
    ['cd web && npx next dev --port 3001 &', 'next', 'cd web && npx next dev -H 127.0.0.1 --port 3001 &'],
    ['npx parcel index.html', 'parcel', 'npx parcel --host 127.0.0.1 index.html'],
    ['npx serve dist -l 4000', 'serve', 'npx serve dist -l tcp://127.0.0.1:4000'],
    ['npx serve dist', 'serve', 'npx serve -l tcp://127.0.0.1:3000 dist'],
    ['node node_modules/vite/bin/vite.js --host true', 'vite', 'node node_modules/vite/bin/vite.js --host 127.0.0.1'],
  ]
  for (const [command, name, local] of cases) {
    expect([command, openServer(command, 'bash')]).toEqual([command, name])
    expect(localForm(command, name)).toBe(local)
    expect([local, openServer(local, 'bash')]).toEqual([local, undefined])
  }
})

test('local servers, containers, clients and text about hosts are left alone', () => {
  for (const c of ['npm run dev', 'next build', 'next --help', 'npx next dev -H localhost', 'python -m http.server --bind ::1', 'npx serve -l tcp://localhost:3000', 'npx parcel build index.html', 'astro dev', 'uvicorn a:b', 'vite --host 127.0.0.1', 'vite --host localhost', 'vite build', 'docker run -e HOST=0.0.0.0 -p 3000:3000 app', 'curl http://0.0.0.0:3000', 'grep -rn "--host 0.0.0.0" .', 'ssh box "vite --host 0.0.0.0"', 'psql --host db', 'npm install --host', 'git commit -m "vite --host 0.0.0.0"', 'echo "npm run dev -- --host"', 'python -m pytest -H 0.0.0.0'])
    expect([c, openServer(c, 'bash')]).toEqual([c, undefined])
  expect(openServer("cat > notes.md <<'EOF'\nserve people\nnext, vite --host\nEOF\necho ok", 'bash')).toBe(undefined)
  expect(openServer("cat > x <<'EOF' && npx http-server\nhello\nEOF", 'bash')).toBe('http-server')
  expect(openServer("Set-Content a.txt @'\nserve\n'@", 'powershell')).toBe(undefined)
})

test('a folder called build, and a proxy to localhost, do not make a server local', () => {
  expect(openServer('npx serve -s build', 'bash')).toBe('serve')
  expect(openServer('npx serve build', 'bash')).toBe('serve')
  expect(openServer('npx http-server dist --proxy http://localhost:3000', 'bash')).toBe('http-server')
})

test('on by default: refused once with the local form and the ways out; the second try runs', async ($, on) => {
  const seen = shell(on)
  const why = refusal(await $.tool.call({ tool: 'Bash', command: 'npx vite --host 0.0.0.0' })) ?? ''
  expect(why).toContain('npx vite --host 127.0.0.1')
  expect(why).toContain('CVE-2026-140097')
  expect(why).toContain('run your command again')
  expect(why).toContain('`devServer` under push-guard')
  expect(seen).toEqual([])
  await $.tool.call({ tool: 'Bash', command: 'npx vite --host 0.0.0.0' })
  expect(seen.length).toBe(1)
})

test('set to off, it runs', OFF, async ($, on) => {
  const seen = shell(on)
  await $.tool.call({ tool: 'Bash', command: 'npx vite --host' })
  expect(seen.length).toBe(1)
})

test('warn mode: it runs, and Claude hears once that it is open', WARN, async ($, on) => {
  const seen = shell(on)
  expect((await $.tool.call({ tool: 'Bash', command: 'npx vite --host' })).context?.join()).toContain('every machine on the network')
  expect((await $.tool.call({ tool: 'Bash', command: 'npx vite --host' })).context ?? []).toEqual([])
  expect(seen.length).toBe(2)
})

test('in Codespaces it runs', async ($, on) => {
  const seen = shell(on, { CODESPACES: 'true' })
  await $.tool.call({ tool: 'Bash', command: 'npx vite --host' })
  expect(seen.length).toBe(1)
})

test('in a container it runs', async ($, on) => {
  const seen = shell(on, {}, ['/.dockerenv'])
  await $.tool.call({ tool: 'Bash', command: 'npx vite --host' })
  expect(seen.length).toBe(1)
})

test('which machines count as somewhere else', async () => {
  const at = (values: (string | undefined)[], files: string[] = []) => isElsewhere(values.map(async v => v), async f => files.includes(f))
  for (const v of ['true', '10.0.0.2 51000 10.0.0.1 22', 'Ubuntu', 'podman']) expect([v, await at([undefined, v])]).toEqual([v, true])
  expect(await at([], ['/run/.containerenv'])).toBe(true)
  expect(await at([undefined, 'false', '', '0'])).toBe(false)
  // What can't be read never makes a laptop look like a server.
  expect(await isElsewhere([Promise.reject(new Error('no'))], () => Promise.reject(new Error('no')))).toBe(false)
})

test('the person wants to open it on a phone', async ($, on) => {
  const seen = shell(on)
  await $.prompt.submit({ text: 'start it so I can open it on my phone' } as Parameters<typeof $.prompt.submit>[0])
  await $.tool.call({ tool: 'Bash', command: 'npx vite --host' })
  expect(seen.length).toBe(1)
})

test('the list holds only what an agent started and others can reach', () => {
  const procs = [
    { pid: 10, parent: 1, command: 'C:\\bin\\claude.exe --resume' },
    { pid: 11, parent: 10, command: 'bash -c "npm run dev"' },
    { pid: 12, parent: 11, command: 'node vite --host' },
    { pid: 20, parent: 1, command: 'node my-own-server.js' },
  ]
  const l = parseListeners('0.0.0.0|5173|12\r\n::|5173|12\r\n127.0.0.1|3000|12\r\n0.0.0.0|8080|20\r\n0.0.0.0|9999|10\r\n')
  expect(agentServers(l, procs).map(s => s.port)).toEqual([5173])
  // A socket on this machine only must not hide an open one of the same process and port.
  expect(agentServers(parseListeners('0.0.0.0|6000|12\n127.0.0.1|6000|12'), procs).map(s => s.address)).toEqual(['0.0.0.0'])
  expect(agentServers(parseListeners('127.0.0.1|6000|12\n0.0.0.0|6000|12\n::|6000|12'), procs).length).toBe(1)
  expect(parseLsof('p12\nf20\nn*:5173\nn[::1]:3000\np20\nn0.0.0.0:80')).toBe('*|5173|12\n[::1]|3000|12\n0.0.0.0|80|20')
})

test('the list never prints an argument that could be a secret', () => {
  expect(programOf('"C:\\Program Files\\nodejs\\node.exe" "C:\\a b\\server.js" --token abc123')).toBe('node.exe server.js')
  expect(programOf('/usr/bin/node --token abc123 server.js')).toBe('node')
  expect(programOf('python3 -m http.server 80')).toBe('python3 http.server')
  expect(programOf('API_KEY=abc123 node x.js')).toBe('a program')
  expect(programOf('ngrok abc123')).toBe('ngrok')
})

// leftovers

test('leftover names, and ordinary ones that look a little like them', () => {
  const left = ['tmp/x.json', 'app/.DS_Store', 'nohup.out', 'src/a.ts.orig', 'server.log', 'debug.js', 'test_output.txt', 'pkg/__pycache__/a.pyc', 'scratch-2.py', 'nul', 'screenshot-1.png', 'web/node_modules/x/i.js']
  expect(strays(left)).toEqual(left)
  expect(strays(['src/debug.ts', 'src/template.ts', 'src/tmpfile.rs', 'tests/fixtures/server.log', 'docs/output.md', 'src/quick-sort.js', 'public/hero.png', 'temperature.py', 'src/login.ts', 'test/index.js', 'CHANGELOG.md', 'src/logs/index.ts', 'debugger.py'])).toEqual([])
  // A repo that keeps logs means to.
  expect(strays(['runs/2/engine.log', 'tmp/x'], ['runs/1/engine.log', 'src/a.ts'])).toEqual(['tmp/x'])
})

test('auto-merge is recognised', () => {
  expect(isAutoMerge('gh pr merge 12 --squash --auto', 'bash')).toBe(true)
  expect(isAutoMerge('gh pr merge 12 --squash', 'bash')).toBe(false)
  expect(isAutoMerge('echo gh pr merge --auto', 'bash')).toBe(false)
})

const SHA = (n: string) => n.repeat(40) + '\n'
function repo(on: On, added: string[], moves = true) {
  let ran = false
  on('process.run', async (_, e) => {
    const a = e.argv.join(' ')
    const stdout = a.includes('rev-parse') ? SHA(ran && moves ? 'b' : 'a') : a.includes('ls-tree') ? 'src/old.ts\0' : a.includes('--name-only') ? added.map(f => f + '\0').join('') : ''
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('session.cwd', async () => ({ value: 'C:/work' }))
  on('env.get', async () => ({ value: 'C:/Users/u' as never }))
  on('tool.call', async () => {
    ran = true
    return { result: 'ok' }
  })
}
const STRAY = { options: { strayFiles: true } }

test('a commit that took in a leftover gets one note, once', STRAY, async ($, on) => {
  repo(on, ['src/a.ts', 'tmp/dump.json'])
  const r = await $.tool.call({ tool: 'Bash', command: 'git add -A && git commit -m x' })
  expect(r.context?.join()).toContain('tmp/dump.json')
  expect(r.context?.join()).not.toContain('src/a.ts')
  expect((await $.tool.call({ tool: 'Bash', command: 'git push origin work' })).context ?? []).toEqual([])
})

test('a commit that did not happen, or a clean one, says nothing', STRAY, async ($, on) => {
  repo(on, ['tmp/dump.json'], false)
  expect((await $.tool.call({ tool: 'Bash', command: 'git commit -m x' })).context ?? []).toEqual([])
})

test('auto-merge gets a note', STRAY, async ($, on) => {
  repo(on, [])
  expect((await $.tool.call({ tool: 'Bash', command: 'gh pr merge 3 --auto --squash' })).context?.join()).toContain('merges by itself')
})

test('off: no note and no extra git call', async ($, on) => {
  repo(on, ['tmp/dump.json'])
  expect((await $.tool.call({ tool: 'Bash', command: 'git commit -m x' })).context ?? []).toEqual([])
})
