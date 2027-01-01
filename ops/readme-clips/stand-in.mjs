// Stands in for the model, so nothing here needs an account: it asks Claude Code to run one command, then stops.
// Every request Claude Code sends is saved as it was sent. The clips' numbers are counted from those files.
// node stand-in.mjs <folder for requests> [command]
import fs from 'node:fs'
import http from 'node:http'

const [, , out, command] = process.argv
fs.mkdirSync(out, { recursive: true })
let n = 0

http
  .createServer((req, res) => {
    let body = ''
    req.on('data', d => (body += d)).on('end', () => {
      const json = o => (res.writeHead(200, { 'content-type': 'application/json' }), res.end(JSON.stringify(o)))
      if (!req.url.startsWith('/v1/messages')) return json({})
      if (req.url.includes('count_tokens')) return json({ input_tokens: Math.round(body.length / 4) })
      const q = JSON.parse(body)
      const id = String(++n).padStart(3, '0')
      const isMain = q.tools?.some(t => t.name === 'Bash')
      if (isMain) fs.writeFileSync(`${out}/${id}.json`, body)
      const isFirst = !q.messages.some(m => m.role === 'assistant')
      const run = isMain && isFirst && command
      const block = run ? { type: 'tool_use', id: `toolu_${id}`, name: 'Bash', input: {} } : { type: 'text', text: '' }
      const delta = run ? { type: 'input_json_delta', partial_json: JSON.stringify({ command, description: 'Run it' }) } : { type: 'text_delta', text: 'ok' }
      const stop = run ? 'tool_use' : 'end_turn'
      const msg = { id: `msg_${id}`, type: 'message', role: 'assistant', model: q.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: Math.round(body.length / 4), output_tokens: 1 } }
      if (!q.stream) return json({ ...msg, content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' })
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const send = (type, d) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`)
      send('message_start', { message: msg })
      send('content_block_start', { index: 0, content_block: block })
      send('content_block_delta', { index: 0, delta })
      send('content_block_stop', { index: 0 })
      send('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 20 } })
      send('message_stop', {})
      res.end()
    })
  })
  .listen(8977, '127.0.0.1')
