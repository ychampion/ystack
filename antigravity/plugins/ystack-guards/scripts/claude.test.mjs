// The guards as Claude Code's cloud sessions run them (the ystack-cloud plugin): `--host claude`, Claude Code's
// input, a PreToolUse deny as `permissionDecision`, and nothing at all outside a cloud session.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { hostFrom, isActive, toClaude } from './lib.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const tmp = name => fs.mkdtempSync(path.join(os.tmpdir(), name))

function run(script, input, env = {}) {
  const base = { ...process.env, CLAUDE_CODE_REMOTE: 'true', ...env }
  for (const k of Object.keys(base)) if (base[k] === undefined) delete base[k]
  const r = spawnSync(process.execPath, [path.join(HERE, script), '--host', 'claude'], { input: JSON.stringify(input), encoding: 'utf8', env: base })
  assert.equal(r.status, 0, r.stderr)
  return JSON.parse(r.stdout)
}
const bash = (command, cwd) => ({ hook_event_name: 'PreToolUse', session_id: 's1', cwd, tool_name: 'Bash', tool_input: { command, description: 'x' } })
const reasonOf = a => a.hookSpecificOutput?.permissionDecisionReason ?? ''

test('host names', () => {
  assert.equal(hostFrom(['node', 'x', '--host', 'claude']), 'claude')
  assert.equal(hostFrom(['node', 'x', '--host', 'devin']), 'devin')
  assert.equal(hostFrom(['node', 'x']), 'antigravity')
  assert.equal(hostFrom(['node', 'x', '--host', 'other']), 'antigravity')
})

test('only the claude host waits for a cloud session', () => {
  assert.equal(isActive('claude', {}), false)
  assert.equal(isActive('claude', { CLAUDE_CODE_REMOTE: 'true' }), true)
  assert.equal(isActive('devin', {}), true)
  assert.equal(isActive('antigravity', {}), true)
})

test('toClaude: a deny is a permissionDecision, ask asks, continue blocks the stop, allow is empty', () => {
  assert.equal(toClaude({ decision: 'deny', reason: 'no' }).hookSpecificOutput.permissionDecision, 'deny')
  assert.equal(toClaude({ decision: 'ask', reason: 'new' }).hookSpecificOutput.permissionDecision, 'ask')
  assert.deepEqual(toClaude({ decision: 'continue', reason: 'check' }, 'Stop'), { decision: 'block', reason: 'check' })
  assert.deepEqual(toClaude({ decision: 'allow' }), {})
})

test('push-guard: a force-push to main is denied in the cloud and left alone on a laptop', () => {
  const dir = tmp('ystack-claude-pg-')
  try {
    spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir })
    const input = bash('git push --force origin main', dir)
    const cloud = run('push-guard.mjs', input)
    assert.equal(cloud.hookSpecificOutput.permissionDecision, 'deny')
    assert.match(reasonOf(cloud), /force-pushes to a protected branch/)
    assert.deepEqual(run('push-guard.mjs', input, { CLAUDE_CODE_REMOTE: undefined }), {})
    assert.deepEqual(run('push-guard.mjs', bash('echo hi', dir)), {})
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('push-guard: making a repo public is denied', () => {
  assert.equal(run('push-guard.mjs', bash('gh repo edit acme/app --visibility public', os.tmpdir())).hookSpecificOutput.permissionDecision, 'deny')
})

test('verify: off unless YSTACK_CLOUD_VERIFY is 1, then asks once', () => {
  const dir = tmp('ystack-claude-verify-')
  const on = { YSTACK_CLOUD_VERIFY: '1', CLAUDE_PLUGIN_DATA: dir, PLUGIN_DATA: undefined }
  const off = { ...on, YSTACK_CLOUD_VERIFY: undefined }
  const edit = { hook_event_name: 'PostToolUse', session_id: 's2', cwd: dir, tool_name: 'Edit', tool_input: { file_path: path.join(dir, 'a.ts') } }
  const check = { hook_event_name: 'PostToolUse', session_id: 's2', cwd: dir, tool_name: 'Bash', tool_input: { command: 'bun test' } }
  const stop = { hook_event_name: 'Stop', session_id: 's2', cwd: dir }
  try {
    run('verify.mjs', edit, off)
    assert.deepEqual(run('verify.mjs', stop, off), {})
    run('verify.mjs', edit, on)
    run('verify.mjs', check, on)
    assert.deepEqual(run('verify.mjs', stop, on), {}, 'a check ran after the edit')
    run('verify.mjs', edit, on)
    run('verify.mjs', { ...check, hook_event_name: 'PostToolUseFailure', error: 'Exit code 1' }, on)
    assert.deepEqual(run('verify.mjs', stop, on), {}, 'a failing check is still a check')
    run('verify.mjs', edit, on)
    const back = run('verify.mjs', stop, on)
    assert.equal(back.decision, 'block')
    assert.match(back.reason, /a\.ts/)
    assert.deepEqual(run('verify.mjs', stop, on), {}, 'asked only once')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('verify: an edit call with no session or no file name is logged, not a crash', () => {
  const r = spawnSync(process.execPath, [path.join(HERE, 'verify.mjs'), '--host', 'devin'], {
    input: JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'edit', tool_input: {} }),
    encoding: 'utf8',
  })
  assert.equal(r.status, 0)
  assert.doesNotMatch(r.stderr, /internal error/)
  assert.match(r.stderr, /no session_id/)
})
