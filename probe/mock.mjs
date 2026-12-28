// Answers every /v1/messages with one short message.
import http from 'node:http'
http.createServer((req, res) => {
  let b = ''
  req.on('data', d => (b += d)).on('end', () => {
    if (!req.url.startsWith('/v1/messages')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{}') }
    if (req.url.includes('count_tokens')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"input_tokens":10}') }
    const q = JSON.parse(b || '{}')
    const msg = { id: 'msg_1', type: 'message', role: 'assistant', model: q.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } }
    if (!q.stream) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ ...msg, content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' })) }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const s = (t, d) => res.write(`event: ${t}\ndata: ${JSON.stringify({ type: t, ...d })}\n\n`)
    s('message_start', { message: msg })
    s('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
    s('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'ok' } })
    s('content_block_stop', { index: 0 })
    s('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } })
    s('message_stop', {})
    res.end()
  })
}).listen(8977, '127.0.0.1')
