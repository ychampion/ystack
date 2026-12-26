// A day without ystack, without touching the user's settings: a settings file that turns the mods off for the sessions
// started with it. Nothing is changed, so there is nothing to put back.

import { MODS } from './bill.ts'

type Settings = { enabledPlugins?: Record<string, unknown>; env?: Record<string, unknown> }

/** The mods' own ids and folders switched off; every other plugin stays as it is. */
export function bareSettings(user: Settings): { off: string[]; text: string } {
  const off = Object.entries(user.enabledPlugins ?? {})
    .filter(([id, isOn]) => isOn !== false && (id.endsWith('@ystack') || MODS.includes(id.replace(/@.*$/, ''))))
    .map(([id]) => id)
  const listed = user.env?.CLAUDE_CODE_PLUGIN_DIRS
  const dirs = typeof listed === 'string' ? listed.split(';').filter(Boolean) : []
  const isMod = (dir: string) => MODS.includes(dir.replace(/[\\/]+$/, '').replace(/^.*[\\/]/, ''))
  const out: { enabledPlugins?: Record<string, false>; env?: Record<string, string> } = {}
  if (off.length > 0) out.enabledPlugins = Object.fromEntries(off.map(id => [id, false as const]))
  if (dirs.some(isMod)) out.env = { CLAUDE_CODE_PLUGIN_DIRS: dirs.filter(d => !isMod(d)).join(';') }
  return { off: [...off, ...dirs.filter(isMod)], text: `${JSON.stringify(out, null, 2)}\n` }
}

export const bareText = (path: string, count: number): string =>
  count === 0
    ? 'No ystack mods are switched on in your user settings, so there is nothing to leave out. Mods given with --plugin-dir or set in a project are left out by not passing them.'
    : [
        `Wrote ${path}. It turns ${count} ystack mods off, only for sessions started with it:`,
        '',
        `  claude --settings "${path}"`,
        '',
        'Your own settings are not changed, so going back is starting `claude` as usual.',
        'This session keeps its mods: a session loads them at the start. To drop one mod here and now: /plugin, disable it, then /reload-plugins (and enable it again the same way).',
        'Skills, agents and settings that ystack-setup wrote (such as the compaction size) stay in force in both.',
        'Work a normal day this way, then compare: /ystack-stats mods shows sessions and days with and without.',
      ].join('\n')
