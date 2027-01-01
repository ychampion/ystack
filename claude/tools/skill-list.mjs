#!/usr/bin/env node
// Keeps Claude Code's list of skills short. Nine ystack skills keep their description in the list every session
// starts with; the others stay installed and are listed by name only, so Claude can still open them and /name still
// works. ./setup runs this for Claude Code; on your own, use ./setup --list nine or ./setup --list all.
//
// It writes `skillOverrides` in ~/.claude/settings.json (Claude Code 2.1.129 and later; older ones ignore it) and
// remembers in ~/.claude/.ystack-list.json which entries are its own. An entry you set is never touched, and one of
// its own that you change or take out stays the way you left it.
//
//   node skill-list.mjs <claude folder> <ystack's skills folder> <keep|nine|all|remove> <backup folder> <dry: 0|1> [installed skill...]
//
// Prints one line when something changed, nothing otherwise. Exit 1: the settings file couldn't be read or written.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** Listed with a description: shown to beat plain Claude, or bringing a tool or facts it doesn't have. */
export const LISTED = ['eval-loop', 'land', 'launch-security', 'make-media', 'openbase', 'taste', 'unhobble', 'visualize', 'writing-for-agents']
const SHORT = 'name-only'

/** Whether only a person can start the skill: Claude never sees those, whatever the settings say. */
function isHidden(root, name) {
  const text = fs.readFileSync(path.join(root, name, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n')
  const head = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? ''
  return /^disable-model-invocation:\s*true\s*$/m.test(head)
}

/**
 * The new overrides and state. `mine` are the names this script set before. Pure: no files.
 * mode: keep (what was chosen before, nine at first), nine, all, remove.
 */
export function plan({ overrides, state, mode, installed, hidden }) {
  const list = mode === 'keep' ? (state.list === 'all' ? 'all' : 'nine') : mode
  const out = { ...overrides }
  const mine = new Set(Array.isArray(state.mine) ? state.mine : [])
  const has = n => Object.prototype.hasOwnProperty.call(out, n)
  const wanted = list === 'nine' ? installed.filter(n => !LISTED.includes(n) && !hidden.includes(n)) : []
  for (const n of [...mine]) {
    if (wanted.includes(n)) continue
    if (out[n] === SHORT) delete out[n]
    mine.delete(n)
  }
  for (const n of wanted) {
    // Set before and no longer there: the person took it out. Only asking for nine again brings it back.
    if (has(n) || (mine.has(n) && mode !== 'nine')) continue
    out[n] = SHORT
    mine.add(n)
  }
  return { overrides: out, state: { list: list === 'remove' ? 'nine' : list, mine: [...mine].sort() } }
}

function readJson(file) {
  let text
  try { text = fs.readFileSync(file, 'utf8') } catch (e) { if (e.code === 'ENOENT') return undefined; throw e }
  if (text.trim() === '') return { value: {}, text }
  const value = JSON.parse(text.replace(/^\uFEFF/, ''))
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('it is not a JSON object')
  return { value, text }
}

/** Written next to the real file and moved into place, with its permissions, so a crash never leaves half a file. */
function writeFile(file, text) {
  let real = file
  try { real = fs.realpathSync(file) } catch { /* new */ }
  let mode = 0o600
  try { mode = fs.statSync(real).mode & 0o777 } catch { /* new */ }
  const tmp = `${real}.ystack-${process.pid}`
  try {
    fs.writeFileSync(tmp, text, { mode })
    fs.renameSync(tmp, real)
  } catch (e) {
    fs.rmSync(tmp, { force: true })
    throw e
  }
}

export function run({ claude, skills, mode, backup, dry, installed }) {
  const file = path.join(claude, 'settings.json')
  const stateFile = path.join(claude, '.ystack-list.json')
  const state = readJson(stateFile)?.value ?? {}
  const before = readJson(file)
  const settings = before?.value ?? {}
  const overrides = settings.skillOverrides ?? {}
  if (typeof overrides !== 'object' || Array.isArray(overrides)) throw new Error('its skillOverrides is not an object')
  const hidden = installed.filter(n => isHidden(skills, n))
  const next = plan({ overrides, state, mode, installed, hidden })

  const same = JSON.stringify(next.overrides) === JSON.stringify(overrides)
  if (!dry) {
    if (!same) {
      const { skillOverrides: _, ...rest } = settings
      const empty = Object.keys(next.overrides).length === 0
      const value = empty ? rest : { ...settings, skillOverrides: next.overrides }
      if (empty && Object.keys(rest).length === 0 && state.made) fs.rmSync(file, { force: true })
      else {
        if (before) {
          fs.mkdirSync(path.join(backup, 'claude'), { recursive: true })
          fs.writeFileSync(path.join(backup, 'claude', 'settings.json'), before.text, { mode: 0o600 })
        }
        const text = before?.text ?? ''
        const indent = /^\uFEFF?\s*\{\r?\n([ \t]+)/.exec(text)?.[1] ?? 2
        const eol = text.includes('\r\n') ? '\r\n' : '\n'
        writeFile(file, (text.startsWith('\uFEFF') ? '\uFEFF' : '') + JSON.stringify(value, null, indent).replace(/\n/g, eol) + (text === '' || /\n$/.test(text) ? eol : ''))
      }
    }
    if (mode === 'remove') fs.rmSync(stateFile, { force: true })
    else {
      const made = state.made === true || (!before && !same)
      const now = JSON.stringify({ ...next.state, ...(made ? { made } : {}) }) + '\n'
      if (now !== JSON.stringify(state) + '\n') writeFile(stateFile, now)
    }
  }

  if (mode === 'remove' || (same && mode === 'keep')) return ''
  const short = installed.filter(n => next.overrides[n] === SHORT && !hidden.includes(n))
  const shown = installed.filter(n => !hidden.includes(n) && (next.overrides[n] ?? 'on') === 'on').length
  const setup = process.env.YSTACK_SETUP_SHOWN || path.join(path.dirname(skills), 'setup')
  const would = dry ? 'would list ' : ''
  if (next.state.list === 'all') return `Skill list: ${would}every ystack skill with its description again${short.length ? `, apart from ${short.length} you set yourself` : ''}. For the short list: ${setup} --list nine`
  return `Skill list: ${would}${shown} ystack skills with their description and ${short.length} by name only, so every session starts smaller. All still work, by themselves or as /name. To list everything again: ${setup} --list all`
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const [claude, skills, mode, backup, dry, ...installed] = process.argv.slice(2)
  try {
    const line = run({ claude, skills, mode, backup, dry: dry === '1', installed })
    if (line) console.log(line)
  } catch (e) {
    console.log(`could not change ${path.join(claude, 'settings.json')}: ${e.message}`)
    process.exit(1)
  }
}
