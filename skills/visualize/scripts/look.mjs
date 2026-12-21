#!/usr/bin/env node
// Render a page at chosen moments, so you can open the pictures and look. No dependencies beyond Chrome,
// Chromium or Edge (set CHROME=/path/to/it if it isn't found).
//   node look.mjs page.html|https://... [--at 0,1,2.5] [--size 1440x900] [--out shots] [--scale 1] [--exact]
// The page is loaded once and runs in real time, as it will for a viewer. --exact loads it once per moment on a
// virtual clock instead: right for comparing neighbouring frames (--at 2,2.05,2.1), wrong for pages that lower
// their quality when frames are slow.
import { execFile, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const args = process.argv.slice(2)
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback
}
const page = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--') && args[i - 1] !== '--exact'))
if (!page) {
  console.error('usage: node look.mjs page.html [--at 0,1,2.5] [--size 1440x900] [--out shots] [--scale 1] [--exact]')
  process.exit(2)
}
const at = opt('at', '0,1,3').split(',').map(Number).sort((a, b) => a - b)
const [width, height] = opt('size', '1440x900').split('x').map(Number)
const out = resolve(opt('out', 'shots'))
const scale = Number(opt('scale', '1'))
if (at.some(t => !(t >= 0)) || !(width > 0) || !(height > 0) || !(scale > 0)) {
  console.error('bad --at, --size or --scale')
  process.exit(2)
}

function playwright() {
  for (const root of [process.env.PLAYWRIGHT_BROWSERS_PATH, join(homedir(), '.cache/ms-playwright'), join(homedir(), 'Library/Caches/ms-playwright'), join(homedir(), 'AppData/Local/ms-playwright')]) {
    if (!root || !existsSync(root)) continue
    for (const d of readdirSync(root).filter(n => n.startsWith('chromium')).sort().reverse())
      for (const p of ['chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-linux64/chrome', 'chrome-linux/chrome', 'chrome-headless-shell-win64/chrome-headless-shell.exe', 'chrome-win64/chrome.exe', 'chrome-win/chrome.exe', 'chrome-headless-shell-mac-arm64/chrome-headless-shell', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium'])
        if (existsSync(join(root, d, p))) return join(root, d, p)
  }
  return undefined
}
const onPath = names => (process.env.PATH ?? '').split(process.platform === 'win32' ? ';' : ':').flatMap(d => names.map(n => join(d, n))).find(p => existsSync(p))
const chrome =
  process.env.CHROME ??
  [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].find(p => existsSync(p)) ??
  playwright() ??
  onPath(['google-chrome', 'chromium', 'chromium-browser'])
if (!chrome) {
  console.error('No Chrome, Chromium or Edge found. Set CHROME=/path/to/chrome.')
  process.exit(1)
}

// Software 3D is slow and only needed where there is no GPU (most servers and CI).
const gl = process.platform === 'linux' && !existsSync('/dev/dri') ? ['--use-angle=swiftshader'] : []
const url = /^https?:/.test(page) ? page : pathToFileURL(resolve(page)).href
if (url.startsWith('file:') && !existsSync(resolve(page))) {
  console.error(`no such file: ${page}`)
  process.exit(1)
}
mkdirSync(out, { recursive: true })
const fileFor = t => join(out, `t${String(t).replace('.', '_')}-${width}x${height}.png`)
const flags = ['--headless', '--no-sandbox', '--hide-scrollbars', '--mute-audio', '--allow-file-access-from-files', ...gl, '--enable-unsafe-swiftshader', `--window-size=${width},${height}`]
const sleep = ms => new Promise(r => setTimeout(r, ms))
const errors = new Set()
let failed = 0

async function exact() {
  for (const t of at) {
    const file = fileFor(t)
    const before = existsSync(file) ? statSync(file).mtimeMs : 0
    const r = await run(chrome, [...flags, '--enable-logging=stderr', `--force-device-scale-factor=${scale}`, `--virtual-time-budget=${Math.max(1, Math.round(t * 1000))}`, `--screenshot=${file}`, url], { timeout: 180_000, maxBuffer: 1 << 26 }).catch(e => e)
    for (const m of String(r.stderr ?? '').match(/CONSOLE[^\n]*(?:Uncaught|Error)[^\n]*/g) ?? []) errors.add(m)
    if (existsSync(file) && statSync(file).mtimeMs > before) console.log(file)
    else {
      failed++
      console.error(`no picture at ${t}s: ${String(r.message ?? r.stderr).slice(0, 300)}`)
    }
  }
}

async function live() {
  const profile = mkdtempSync(join(tmpdir(), 'look-'))
  const child = spawn(chrome, [...flags, '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' })
  const gone = new Promise(r => child.once('exit', r))
  try {
    const portFile = join(profile, 'DevToolsActivePort')
    for (let i = 0; i < 300 && !(existsSync(portFile) && readFileSync(portFile, 'utf8').includes('\n')); i++) await sleep(100)
    const port = readFileSync(portFile, 'utf8').split('\n')[0]
    const target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page')
    const ws = new WebSocket(target.webSocketDebuggerUrl)
    await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = no)))
    let id = 0
    let loaded
    const isLoaded = new Promise(r => (loaded = r))
    const waiting = new Map()
    ws.onmessage = m => {
      const d = JSON.parse(m.data)
      if (d.id) waiting.get(d.id)?.(d)
      else if (d.method === 'Page.loadEventFired') loaded()
      else if (d.method === 'Runtime.exceptionThrown') errors.add(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text)
      else if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') errors.add(d.params.args.map(a => a.value ?? a.description).join(' '))
    }
    const send = (method, params = {}) =>
      new Promise((ok, no) => {
        const n = ++id
        const timer = setTimeout(() => no(new Error(`${method} took over 90 s`)), 90_000)
        waiting.set(n, d => (clearTimeout(timer), d.error ? no(new Error(d.error.message)) : ok(d.result)))
        ws.send(JSON.stringify({ id: n, method, params }))
      })
    await send('Page.enable')
    await send('Runtime.enable')
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: width < 600 })
    await send('Page.navigate', { url })
    await Promise.race([isLoaded, sleep(30_000)])
    const start = Date.now()
    for (const t of at) {
      await sleep(Math.max(0, start + t * 1000 - Date.now()))
      try {
        const shot = await send('Page.captureScreenshot', { format: 'png' })
        writeFileSync(fileFor(t), Buffer.from(shot.data, 'base64'))
        const late = (Date.now() - start) / 1000 - t
        console.log(fileFor(t) + (late > 1 ? `  (taken ${late.toFixed(1)} s late: slow to draw here)` : ''))
      } catch (e) {
        failed++
        console.error(`no picture at ${t}s: ${e.message}`)
      }
    }
    ws.close()
  } finally {
    child.kill()
    await Promise.race([gone, sleep(5000)])
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    } catch {
      // the browser can hold a file for a moment; the folder is in the temp directory
    }
  }
}

// WebSocket is built in from Node 22; without it only the virtual clock works.
if (args.includes('--exact') || typeof WebSocket === 'undefined') await exact()
else await live()
for (const e of [...errors].slice(0, 5)) console.error(`  page error: ${String(e).slice(0, 240)}`)
process.exit(failed ? 1 : 0)
