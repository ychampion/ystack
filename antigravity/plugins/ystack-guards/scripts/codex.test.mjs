// The guards as Codex runs them: `--host codex`, the shell tool named `Bash`, patches in `tool_input.command`,
// and answers Codex accepts (it treats `permissionDecision: "ask"` as unsupported and runs the command).
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { shellCall, toCodex } from './lib.mjs'
import { decideDevin, devinEditedFiles, recordDevin } from './verify.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const bash = (command, cwd) => ({ hook_event_name: 'PreToolUse', session_id: 's1', cwd, tool_name: 'Bash', tool_input: { command } })
const PATCH = '*** Begin Patch\n*** Add File: src/a.js\n+export const a = 1\n*** Update File: README.md\n@@\n-x\n+y\n*** End Patch'

function run(script, input, env = {}) {
  const r = spawnSync(process.execPath, [path.join(HERE, script), '--host', 'codex'], {
    input: JSON.stringify(input),
    encoding: 'utf8',
    env: { ...process.env, ...env },
  })
  assert.equal(r.status, 0, r.stderr)
  return { out: JSON.parse(r.stdout), err: r.stderr }
}

function tmp(name, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), name))
  try {
    return fn(dir)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

test('shellCall reads Codex Bash calls', () => {
  const cwd = os.tmpdir()
  assert.deepEqual(shellCall(bash('git status', cwd)), { command: 'git status', cwd: path.resolve(cwd) })
  assert.equal(shellCall({ tool_name: 'apply_patch', tool_input: { command: PATCH } }), undefined)
})

test('toCodex never answers "ask": it blocks and sends the question to the user', () => {
  assert.deepEqual(toCodex({ decision: 'allow' }), {})
  assert.deepEqual(toCodex(undefined), {})
  assert.deepEqual(toCodex({ decision: 'deny', reason: 'no' }), { decision: 'block', reason: 'no' })
  const asked = toCodex({ decision: 'ask', reason: 'left-pad is 2 days old' })
  assert.equal(asked.decision, 'block')
  assert.match(asked.reason, /^left-pad is 2 days old/)
  assert.match(asked.reason, /Ask the user/)
})

test('push-guard blocks a Codex force-push to main and says nothing about the rest', () => {
  tmp('ystack-codex-pg-', dir => {
    assert.equal(spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir }).status, 0)
    assert.equal(run('push-guard.mjs', bash('git push -f origin main', dir)).out.decision, 'block')
    assert.deepEqual(run('push-guard.mjs', bash('echo hi', dir)).out, {})
  })
})

test('verify reads the files in a Codex patch, asks once, and a check clears it', () => {
  assert.deepEqual(devinEditedFiles({ command: PATCH }), ['src/a.js', 'README.md'])
  tmp('ystack-codex-v-', dir => {
    const post = (tool_name, command) => ({ hook_event_name: 'PostToolUse', session_id: 's1', tool_name, tool_input: { command } })
    const stop = { hook_event_name: 'Stop', session_id: 's1', stop_hook_active: false }
    recordDevin(post('apply_patch', PATCH), { dir })
    recordDevin(post('Bash', 'npm test'), { dir })
    assert.deepEqual(decideDevin(stop, { dir }), {})
    recordDevin(post('apply_patch', PATCH), { dir })
    const back = decideDevin(stop, { dir })
    assert.equal(back.decision, 'continue')
    assert.match(back.reason, /1 file\(s\) \(a\.js\)/)
    assert.deepEqual(decideDevin(stop, { dir }), {})
  })
})

test('verify starts afresh when its own record is damaged, instead of going quiet for the session', () => {
  tmp('ystack-codex-bad-', dir => {
    fs.writeFileSync(path.join(dir, 'verify-devin-s1.json'), '{half')
    const env = { PLUGIN_DATA: dir }
    const edit = { hook_event_name: 'PostToolUse', session_id: 's1', tool_name: 'apply_patch', tool_input: { command: PATCH } }
    assert.doesNotMatch(run('verify.mjs', edit, env).err, /internal error/)
    assert.equal(run('verify.mjs', { hook_event_name: 'Stop', session_id: 's1', stop_hook_active: false }, env).out.decision, 'block')
  })
})
