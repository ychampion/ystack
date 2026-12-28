// The guards as OpenCode calls them: in process, through the hooks of version 2 (`setup`) and 1 (`server`).
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'

import plugin, { objection } from './index.js'

let dir
before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ystack-opencode-'))
  assert.equal(spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: dir }).status, 0)
})
after(() => fs.rmSync(dir, { recursive: true, force: true }))

test('OpenCode 2: a force-push to main throws, other commands and tools pass', async () => {
  let hook
  await plugin.setup({ location: { directory: dir }, tool: { hook: async (name, fn) => void (hook = { name, fn }) } })
  assert.equal(hook.name, 'execute.before')
  await assert.rejects(hook.fn({ tool: 'bash', input: { command: 'git push --force origin main' } }), /protected branch: main/)
  await assert.rejects(hook.fn({ tool: 'shell', input: { command: 'git push -f origin main', workdir: dir } }), /push-guard/)
  await hook.fn({ tool: 'bash', input: { command: 'echo hi' } })
  await hook.fn({ tool: 'read', input: { filePath: 'git push --force origin main' } })
  await hook.fn({ tool: 'bash', input: undefined })
})

test('OpenCode 1: the same through tool.execute.before', async () => {
  const hooks = await plugin.server({ directory: dir })
  await assert.rejects(hooks['tool.execute.before']({ tool: 'bash' }, { args: { command: 'git push --force origin main' } }), /push-guard/)
  await hooks['tool.execute.before']({ tool: 'bash' }, { args: { command: 'echo hi' } })
})

test('an "ask" stops the command and names the user; a crash or a slow guard lets it through', async () => {
  const guards = answer => ({ guards: [['g', answer]], budgetMs: 20 })
  assert.match(await objection('npm i x', dir, guards(() => ({ decision: 'ask', reason: 'two days old' }))), /^two days old[\s\S]*Ask the user/)
  assert.equal(await objection('npm i x', dir, guards(() => { throw new Error('boom') })), undefined)
  assert.equal(await objection('npm i x', dir, guards(() => new Promise(() => {}))), undefined)
  assert.equal(await objection('npm i x', dir, guards(() => ({ decision: 'allow' }))), undefined)
})
