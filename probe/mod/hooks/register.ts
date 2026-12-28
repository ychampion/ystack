import type { EngineInterface, Register } from 'claude-code'
const lines: string[] = []
async function note($: EngineInterface, text: string) {
  const f = (await $.env.get('PROBE_LOG')) ?? '/tmp/probe.log'
  lines.push(`${await $.clock.now()} ${text}`)
  await $.fs.write(f, lines.join('\n') + '\n')
}
export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await note($, 'execpath ' + (await $.env.get('CLAUDE_CODE_EXECPATH')))
    await $.command.register({ name: 'probe', description: 'probe' })
    const surfaces = await $.session.surfaces().catch(err => String(err))
    await note($, `start ${JSON.stringify(e)} surfaces=${JSON.stringify(surfaces)} entry=${await $.env.get('CLAUDE_CODE_ENTRYPOINT')}`)
    $.ui.toast('probe toast')
    $.ui.log('probe log line')
    $.clock.after(3000, () => void note($, 'timer 3s after start'))
    return next(e)
  })
  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    await note($, 'turn complete')
    $.clock.after(4000, () => void note($, 'timer 4s after turn').then(() => { $.ui.log('probe log after turn'); $.ui.toast('probe toast after turn') }))
    return r
  })
  on('command.run', { command: 'probe' }, async $ => {
    await note($, 'command ran')
    return { text: 'probe command reply' }
  })
}
