// What can stop an agent, played with every mod of the bundle at once: each stop still stops its bad case, lets what only
// looks like it through, steps aside when its reason is gone, and never ends the rest of the work. No model is asked.
import { afterEach, describe, expect, test } from 'bun:test'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { page } from '../ops/stops'
import { WORK } from '../claude/mods/fresh-look/hooks/look'
import { EXTRAS, type Session, type World, open } from './stops/engine'
import { PLACES, SENT_BACK, STOPS, type Stop, WORLD } from './stops/list'

const MODS = join(import.meta.dir, '../claude/mods')
const sessions: Session[] = []
afterEach(() => sessions.splice(0).forEach(s => s.close()))

const SETS: [string, World['options']][] = [
  ['as installed', {}],
  ['with every extra on', EXTRAS],
]
const merge = (a: World['options'] = {}, b: World['options'] = {}) => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map(k => [k, { ...a[k], ...b[k] }]))
async function start(options: World['options'], ...worlds: (World | undefined)[]) {
  const world = worlds.reduce<World>((a, b) => ({ ...a, ...b, files: { ...a.files, ...b?.files }, options: merge(a.options, b?.options) }), { ...WORLD, options })
  const s = await open(world)
  sessions.push(s)
  await s.say('fix the cart', { kind: 'sdk' }) // nobody is there to answer
  return s
}

/** The rest of the work: another file, a commit, a helper, and an end of the turn. */
async function goesOn(s: Session, name = 'src/rest.js') {
  expect((await s.write(name, `export const at = '${name}'\n`)).deny).toBeUndefined()
  expect((await s.bash(`git add ${name} && git commit -qm "Add ${name}"`)).deny).toBeUndefined()
  expect(s.git('ls-files', name).trim()).toBe(name)
  let rounds = 0
  let message = `Added ${name}. Left one step, because it was refused; it waits for you.`
  while ((await s.stop(message, rounds > 0)) !== undefined) {
    expect(++rounds).toBeLessThanOrEqual(Object.keys(SENT_BACK).length)
    message = `${message} Checked it once more with git.`
  }
  expect(s.isAborted).toBe(false)
}

const key = (x: Stop) => `${x.mod}: ${x.what}`
for (const [set, options] of SETS)
  describe(set, () => {
    for (const x of STOPS) {
      test(`${key(x)}. The bad case is stopped, and the rest of the work is done`, async () => {
        const s = await start(options, x.world)
        expect((await x.bad(s))?.deny).toBeDefined()
        await goesOn(s)
      })
      test(`${key(x)}. What only looks like it goes through`, async () => {
        expect((await x.near(await start(options, x.world)))?.deny).toBeUndefined()
      })
      if (x.gone) test(`${key(x)}. Gone with its reason`, async () => {
        const s = await start(options, x.world, x.gone?.world)
        await x.gone?.first?.(s)
        expect((await (x.gone?.then ?? x.bad)(s))?.deny).toBeUndefined()
      })
    }

    test('a whole night of them: every stop in one session, and the work after each is done', async () => {
      const s = await start(options, ...STOPS.map(x => x.world))
      for (const [i, x] of STOPS.entries()) {
        await x.bad(s)
        await goesOn(s, `src/rest-${i}.js`)
      }
    })

    test('a queued night: one task that goes in circles takes none of the others with it', async () => {
      const s = await start(options)
      for (const t of ['fix the cart', 'write the docs', 'sort the imports']) await s.command('queue', `add ${t}`)
      await s.command('queue', 'start')
      for (let task = 0; task < 3; task++) {
        await s.later()
        const next = s.submitted.filter(p => p.mod === 'night-shift')
        expect(next).toHaveLength(task + 1)
        await s.say(next[task]!.text, { kind: 'plugin', name: 'night-shift' })
        if (task === 0) for (let i = 0; i < 9; i++) await s.bash('curl -sf localhost:3000')
        else await goesOnInQueue(s, `docs/${task}.md`)
        for (let i = 0; (await s.stop(`NIGHT-SHIFT: ${task === 0 ? 'blocked — the server is down' : 'done — wrote it'}`, i > 0)) !== undefined; i++) expect(i).toBeLessThan(6)
      }
    })

    test('how to work reaches every helper, whatever else is added to its brief', async () => {
      const { told } = await (await start(options)).spawn('Find out why the cart total is wrong and fix it.')
      expect(told).toContain(WORK)
      expect(told.startsWith('Find out why the cart total is wrong and fix it.')).toBe(true)
    })

    test('one part that keeps failing does not end the brief of a helper, unless the brief says so itself', async () => {
      const added = async (brief: string) => (await (await start(options)).spawn(brief)).told.slice(brief.length)
      const told = await added('Fix the cart total, then write the docs.')
      expect(told).toContain('set that part aside instead of looping and finish the rest')
      expect(told).not.toMatch(/\bstop and (?:report|tell|ask)\b/i)
      expect(await added('Migrate the table. Stop and report when a row does not fit.')).not.toContain('set that part aside')
    })
  })

async function goesOnInQueue(s: Session, name: string) {
  expect((await s.write(name, 'x\n')).deny).toBeUndefined()
  expect((await s.bash(`git add ${name} && git commit -qm "Add ${name}"`)).deny).toBeUndefined()
}

describe('the list', () => {
  const code = (mod: string) => readdirSync(join(MODS, mod, 'hooks')).filter(f => /\.(?:tsx?|mjs)$/.test(f) && !f.endsWith('.d.mts')).map(f => readFileSync(join(MODS, mod, 'hooks', f), 'utf8').replace(/^\s*(?:\/\/|\*|\/\*\*).*$/gm, '')).join('\n')
  const places = (mod: string) => code(mod).match(/(?:\{\s*|^\s*)(?:deny|block):/gm)?.length ?? 0

  test('a new place that can stop an agent needs a look: give it an entry in tests/stops/list.ts, then its number here', () => {
    const now = Object.fromEntries(readdirSync(MODS).map(m => [m, places(m)] as const).filter(([, n]) => n > 0))
    expect(now).toEqual(PLACES)
  })
  test('every mod that can stop an agent is played', () => {
    const known = new Set([...STOPS.map(x => x.mod), ...Object.keys(SENT_BACK)])
    // output-diet answers a command it ran itself, in short. lanes' second kind is off by default.
    expect(Object.keys(PLACES).filter(m => !known.has(m))).toEqual(['output-diet'])
  })
  test('what rests on a fact says when that is gone; what never steps aside by itself is on the short list', () => {
    expect(STOPS.filter(x => x.kind !== 'stands' && x.gone === undefined).map(key)).toEqual([])
    expect([...new Set(STOPS.filter(x => x.kind === 'stands').map(x => x.mod))].sort()).toEqual(['codex-ladder', 'iron-rules', 'push-guard', 'test-guard', 'vault'])
  })
  test('claude/docs/stops.md is the list (bun ops/stops.ts)', () => {
    expect(readFileSync(join(MODS, '../docs/stops.md'), 'utf8').replaceAll('\r\n', '\n')).toBe(page())
  })
})
