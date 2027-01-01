// /ystack: the extras that ship switched off, one-line ideas about them for those who want them, and the doctor.
import type { EngineInterface, Register } from 'claude-code'

import { type Found, type SettingsFile, checkAuto, checkHook, checkRules, doctorText, hookCommands, scriptOf } from './doctor.ts'
import { EXTRAS, type Trigger, ideaText, isOn, listText, optionPath, pickIdea, pluginKey, readSaid } from './extras.ts'
import { claudeDir, freeBackup, norm, parseSettings, readOrUndefined } from './files.ts'
import type { Settings } from './items.ts'
import { removeClean, setAt } from './jsonedit.ts'

const IDEAS = 'ideas' // whether the person wants them
const SAID = 'ideasSaid'
const INVITED = 'ideasInvited'

const HELP = ['/ystack: extras and what is on', '/ystack on <id>, /ystack off <id>', '/ystack ideas on|off: now and then one line about an extra that fits (shown to you only, no tokens)', '/ystack doctor: settings that look right and do nothing', '/ystack upgrade-model: after a new model ships'].join('\n')

async function userSettings($: EngineInterface): Promise<{ path: string; raw?: string; text: string; bom: string; settings: Settings; dirs: string; error?: string }> {
  const path = `${await claudeDir($)}/settings.json`
  const raw = await readOrUndefined($, path)
  const p = parseSettings(raw, path)
  const dirs = (await $.env.get('CLAUDE_CODE_PLUGIN_DIRS')) ?? ''
  return { path, raw, text: p.text ?? '{}\n', bom: p.bom, settings: p.settings, dirs, error: p.error }
}

async function turn($: EngineInterface, id: string, isTurningOn: boolean): Promise<string> {
  const x = EXTRAS.find(e => e.id === id)
  if (id === 'push-guard-dev-server') return 'That one is part of push-guard now and on by default. Turn it on or off in /config: `devServer` under push-guard.'
  if (x === undefined) return `No extra called "${id}". /ystack lists them.`
  const s = await userSettings($)
  if (s.error) return `Nothing changed: ${s.error}.`
  const key = pluginKey(x.mod, s.settings, s.dirs)
  if (key === undefined) return `${x.id} is part of the ${x.mod} mod, which isn't installed: /plugin install ${x.mod} --marketplace ychampion/ystack`
  if (isOn(x, key, s.settings) === isTurningOn) return `${x.id} is already ${isTurningOn ? 'on' : 'off'}.`
  const path = optionPath(key, x.option)
  let text = removeClean(s.text, path)
  if (isTurningOn) {
    const r = setAt(s.text, path, JSON.stringify(x.value))
    if ('error' in r) return `Nothing changed: ${r.error}.`
    text = r.text
  }
  JSON.parse(text) // never write settings that don't parse
  if (s.raw !== undefined) await $.fs.write(await freeBackup($, s.path, new Date(await $.clock.now()).toISOString().slice(0, 10)), s.raw)
  await $.fs.write(s.path, s.bom + text)
  return `${x.id} is ${isTurningOn ? 'on' : 'off'}: ${x.line}${isTurningOn ? ` Cost: ${x.cost}.` : ''}\nRun /reload-plugins to apply it here; new sessions have it.`
}

async function doctor($: EngineInterface): Promise<string> {
  const root = norm(await $.session.root())
  const home = norm((await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '')
  const user = await userSettings($)
  const files: SettingsFile[] = [{ path: user.path, scope: 'user', json: user.settings }]
  // Claude Code skips a settings file it can't parse, so nothing in it holds.
  const broken = user.error === undefined ? [] : [user.error]
  for (const [name, scope] of [['settings.json', 'project'], ['settings.local.json', 'local']] as const) {
    const path = `${root}/.claude/${name}`
    if (path === user.path) continue
    const raw = await readOrUndefined($, path)
    if (raw === undefined) continue
    const { settings, error } = parseSettings(raw, path)
    files.push({ path, scope, json: settings })
    if (error !== undefined) broken.push(error)
  }
  const claude: { path: string; text: string }[] = []
  const agents: { path: string; text: string }[] = []
  for (let dir = root; ; dir = dir.slice(0, dir.lastIndexOf('/'))) {
    for (const [name, list] of [['CLAUDE.md', claude], ['.claude/CLAUDE.md', claude], ['CLAUDE.local.md', claude], ['AGENTS.md', agents], ['.claude/AGENTS.md', agents]] as const) {
      const path = `${dir}/${name}`
      // The user's own files in ~/.claude are no project's instructions: ~/.claude/CLAUDE.md loads beside any AGENTS.md.
      const text = path.startsWith(`${home}/.claude/`) ? undefined : await readOrUndefined($, path).catch(() => undefined)
      if (text !== undefined) list.push({ path, text })
    }
    if (!/[^/:]\//.test(dir)) break
  }
  const hooks = hookCommands(files)
  const found: Found[] = [...broken.map(what => ({ area: 'settings' as const, what: `${what}.`, fix: 'Correct the JSON; until then none of its settings are checked here.' })), ...checkRules(claude, agents), ...checkAuto(files)]
  for (const h of hooks) {
    const script = scriptOf(h.command, root, home)
    if (script !== undefined) found.push(...checkHook(h, script, (await readOrUndefined($, script).catch(() => undefined)) ?? null))
  }
  return doctorText(found, `${claude.length + agents.length} instruction file(s), ${hooks.length} hook(s) and ${files.length} settings files`)
}

let isWanted = false
let isPersonHere = false

/** Shown to the person only: it never enters the conversation, so it costs nothing. */
async function idea($: EngineInterface, kind: Trigger['on'], text: string): Promise<void> {
  if (!isWanted) return
  const said = readSaid(await $.store.get(SAID))
  const now = await $.clock.now()
  const s = await userSettings($)
  const x = pickIdea(kind, text, said, now, s.settings, s.dirs)
  if (x === undefined) return
  await $.store.set(SAID, [...said, { id: x.id, at: now }])
  $.ui.toast(ideaText(x), { timeoutMs: 15_000 })
}

/** Called from the mod's one session.start hook. */
export async function startHub($: EngineInterface, isInteractive: boolean): Promise<void> {
  await $.command.register({ name: 'ystack', description: 'ystack extras that are off until you turn them on, one-line ideas, and a doctor for settings that do nothing', argumentHint: '[on|off <id>] | ideas on|off | doctor | upgrade-model' })
  isPersonHere = isInteractive
  if (!isInteractive) return
  const wish = await $.store.get(IDEAS).catch(() => undefined)
  isWanted = wish === true
  if (wish !== undefined || EXTRAS.length === 0 || (await $.store.get(INVITED)) === true) return
  await $.store.set(INVITED, true)
  $.ui.toast('ystack has extras that are off until you want them: /ystack. For a one-line idea now and then: /ystack ideas on', { timeoutMs: 15_000 })
}

/** After a reply, from the mod's one turn.complete hook. */
export function hubReply($: EngineInterface, answer: string): void {
  void idea($, 'reply', answer).catch(() => undefined)
}

export const hub: Register = on => {
  on('prompt.submit', async ($, e, next) => {
    if ((e.origin.kind === 'composer' || e.origin.kind === 'bridge') && e.command === undefined) void idea($, 'prompt', e.text).catch(() => undefined)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', { tool: ['Bash', 'PowerShell'] }, async ($, e, next) => {
    if (isWanted && e.agentId === undefined) void idea($, 'command', e.command).catch(() => undefined)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'ystack' }, async ($, e) => {
    const [cmd = '', arg = ''] = e.args.trim().split(/\s+/)
    if (cmd === '') {
      const s = await userSettings($)
      return { text: s.error ?? listText(s.settings, s.dirs) }
    }
    if (cmd === 'doctor') return { text: await doctor($) }
    if (cmd === 'upgrade-model') {
      if (isPersonHere) void $.prompt.suggest({ text: '/model-checkup upgrade' })
      return { text: 'Press Tab for /model-checkup upgrade: it looks for old model pins, wording that works against the new model, and an effort level worth trying.' }
    }
    // Settings change how Claude works, so only the person changes them.
    if (e.origin.kind !== 'composer' && e.origin.kind !== 'bridge') return { text: `Only you can change extras: type the command yourself.\n${HELP}` }
    if (cmd === 'on' || cmd === 'off') return { text: await turn($, arg, cmd === 'on') }
    if (cmd === 'ideas' && (arg === 'on' || arg === 'off')) {
      isWanted = arg === 'on'
      await $.store.set(IDEAS, isWanted)
      return { text: isWanted ? 'Ideas are on: at most one line a day, each idea once, shown to you only. /ystack ideas off stops them.' : 'Ideas are off.' }
    }
    return { text: HELP }
  })
}
