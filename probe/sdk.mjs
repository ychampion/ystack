import { query } from '@anthropic-ai/claude-agent-sdk'
const wait = ms => new Promise(r => setTimeout(r, ms))
const [,, label, hold, sources, entry] = process.argv
const env = { ...process.env, PROBE_LOG: `/tmp/probe-${label}.log` }
if (entry) env.CLAUDE_CODE_ENTRYPOINT = entry; else delete env.CLAUDE_CODE_ENTRYPOINT
async function* input() {
  yield { type: 'user', message: { role: 'user', content: 'say ok' }, parent_tool_use_id: null, session_id: '' }
  if (Number(hold)) await wait(Number(hold))
}
const opts = { env, pathToClaudeCodeExecutable: process.env.CLAUDE_BIN }
if (sources) opts.settingSources = sources === 'none' ? [] : sources.split(',')
const t0 = Date.now()
for await (const m of query({ prompt: Number(hold) ? input() : 'say ok', options: opts })) {
  if (m.type === 'system' || m.type === 'result') console.log(Date.now() - t0, m.type, m.subtype, m.type === 'system' && m.subtype === 'init' ? JSON.stringify(m.plugins?.map(p => p.name)) : JSON.stringify(m).slice(0, 220))
}
console.log('ended', Date.now() - t0)
process.exit(0)
