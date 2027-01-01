import type { EngineInterface, Register } from 'claude-code'

import { type Pack, asked, note, parse } from './lib.mjs'

const norm = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '')

/** The packs in one folder; none when it isn't there. */
async function packsIn($: EngineInterface, dir: string, where: string): Promise<Pack[]> {
  const entries = await $.fs.list(dir).catch(() => [])
  const found = await Promise.all(
    [...entries]
      .filter(e => e.kind === 'dir' && !e.name.startsWith('.'))
      .sort((a, b) => (a.name < b.name ? -1 : 1))
      .map(async e => {
        const file = `${dir}/${e.name}/PACK.md`
        return parse(await $.fs.read(file).catch(() => undefined), file, where)
      }),
  )
  return found.filter((p): p is Pack => p !== undefined)
}

/** ystack's own packs (the installed skill, else a checkout, else the marketplace's copy), then the person's, then the repo's. */
async function allPacks($: EngineInterface): Promise<Pack[]> {
  const home = norm((await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? '')
  const config = norm((await $.env.get('CLAUDE_CONFIG_DIR')) ?? `${home}/.claude`)
  let ours: Pack[] = []
  for (const at of [`${config}/skills/packs`, `${home}/ystack/skills/packs`, `${config}/plugins/marketplaces/ystack/skills/packs`]) {
    ours = await packsIn($, `${at}/packs`, '')
    if (ours.length > 0) break
  }
  const root = norm(await $.session.root())
  return [...ours, ...(await packsIn($, `${home}/.ystack/packs`, 'yours')), ...(root === home ? [] : await packsIn($, `${root}/.ystack/packs`, 'from this repo'))]
}

export const register: Register = on => {
  on('prompt.submit', async ($, e, next) => {
    const isPerson = e.origin.kind === 'composer' || e.origin.kind === 'bridge'
    // Nothing is read or added unless the person's own message says "pack".
    if (!isPerson || e.command !== undefined || e.isMeta || !/pack/i.test(e.text)) return next(e)
    const packs = await allPacks($)
    const want = asked(e.text, packs)
    if (!want) return next(e)
    return next({ ...e, context: [...(e.context ?? []), note(packs, want.names)] })
  }).catch(($, e, next) => next(e))
}
