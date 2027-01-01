import { expect, test } from 'claude-code/testing'

const CI = '---\nname: ci\nproblem: Slow CI\nuse: runs people wait for\nnot: one flaky test\nalso: pipeline\nchecked: 2027-01-02\n---\n# CI\n'
const UI = '---\nname: ui\nproblem: A plain UI\nuse: pages that look generic\nnot: settings forms\nchecked: 2027-01-02\n---\n# UI\n'

/** On Windows the engine hands a hook `D:\home\me` for `/home/me`. */
const plain = (e: unknown) => (e as { path: string }).path.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')

/** A machine with these files; returns what a message adds to the conversation, and how many folders were read. */
function machine(on: Parameters<Parameters<typeof test>[1]>[1], files: Record<string, string>) {
  const seen = { context: [] as readonly string[], lists: 0 }
  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/me' : undefined }) as never)
  on('session.root', () => ({ value: '/work/app' }))
  on('fs.list', (_, e) => {
    seen.lists++
    const at = `${plain(e)}/`
    const names = new Set(Object.keys(files).filter(f => f.startsWith(at)).map(f => f.slice(at.length).split('/')[0]!))
    return { value: [...names].map(name => ({ name, kind: 'dir', size: 0, mtimeMs: 1 })) } as never
  })
  on('fs.read', (_, e) => ({ value: files[plain(e)] }) as never)
  on('prompt.submit', (_, e) => {
    seen.context = e.context ?? []
    return { text: e.text } as never
  })
  return seen
}

test('#packs brings the list, a name brings that pack, and everything else brings nothing', async ($, on) => {
  const seen = machine(on, {
    '/home/me/.claude/skills/packs/packs/ci/PACK.md': CI,
    '/home/me/.claude/skills/packs/packs/ui/PACK.md': UI,
    '/work/app/.ystack/packs/maps/PACK.md': UI.replace('name: ui', 'name: maps'),
  })
  type Submit = Parameters<typeof $.prompt.submit>[0]
  const say = async (text: string, kind = 'composer') => {
    seen.context = []
    seen.lists = 0
    await $.prompt.submit({ text, origin: { kind }, wait: false } as Submit)
    return seen.context.join('\n')
  }
  expect(await say('make the login page load faster')).toBe('')
  expect(seen.lists).toBe(0)
  expect(await say('update the packages and run the tests')).toBe('')

  const list = await say('our landing page looks dull, refer to hashtag packs')
  expect(list).toContain('- ci: Slow CI')
  expect(list).toContain('- ui: A plain UI')
  expect(list).toContain('maps (from this repo)')

  const one = await say('the build takes 20 minutes #packs ci')
  expect(one).toContain('/home/me/.claude/skills/packs/packs/ci/PACK.md')
  expect(one).not.toContain('- ui')
  expect(await say('#packs ci', 'peer')).toBe('')
})

test('without the skill, the copy that came with the marketplace is used', async ($, on) => {
  const seen = machine(on, { '/home/me/.claude/plugins/marketplaces/ystack/skills/packs/packs/ci/PACK.md': CI })
  type Submit = Parameters<typeof $.prompt.submit>[0]
  await $.prompt.submit({ text: '#packs', origin: { kind: 'composer' }, wait: false } as Submit)
  expect(seen.context.join('\n')).toContain('/marketplaces/ystack/skills/packs/packs/ci/PACK.md')
})
