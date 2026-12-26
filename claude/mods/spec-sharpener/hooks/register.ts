import type { Register } from 'claude-code'

import { NOTES_NOTE, ONE_BY_ONE_NOTE, SHARPEN_NOTE, isBuild, isOpenBuild } from './sharpen.ts'

export const register: Register = (on, options) => {
  const question = options.oneByOne === true ? ONE_BY_ONE_NOTE : SHARPEN_NOTE
  let isNoted = false // the notes line stands in the conversation

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'sharpen', description: 'spec-sharpener on/off (asks pointed questions on large open builds)', argumentHint: 'on|off' })
    isNoted = false
    return next(e)
  })

  on('command.run', { command: 'sharpen' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg !== 'on' && arg !== 'off') return { text: `spec-sharpener is ${(await $.store.get('off')) === true ? 'off' : 'on'}. Use /sharpen on|off.` }
    await $.store.set('off', arg === 'off')
    return { text: `spec-sharpener ${arg}.` }
  })

  on('prompt.submit', async ($, e, next) => {
    const isPerson = e.origin.kind === 'composer' || e.origin.kind === 'bridge'
    const isAlone = e.origin.kind === 'sdk' // `claude -p`: nobody there to answer, all the more reason to keep notes
    if ((!isPerson && !isAlone) || e.command !== undefined || e.isMeta) return next(e)
    const isAsking = isPerson && isOpenBuild(e.text)
    const isNoting = options.notes === true && !isNoted && isBuild(e.text)
    if ((!isAsking && !isNoting) || (await $.store.get('off')) === true) return next(e)
    if (isNoting) isNoted = true
    return next({ ...e, context: [...(e.context ?? []), ...(isAsking ? [question] : []), ...(isNoting ? [NOTES_NOTE] : [])] })
  })

  if (options.notes === true) {
    on('session.compact', async ($, e, next) => {
      const done = await next(e)
      if (e.agentId === undefined) isNoted = false // the line went with the old messages
      return done
    }).catch(($, e, next) => next(e))
  }
}
