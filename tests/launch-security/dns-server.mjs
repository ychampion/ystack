// A small DNS server for the tests: answers TXT and MX from a plain object over UDP. Names not listed don't exist.
import dgram from 'node:dgram'

const name = n => Buffer.concat([...n.split('.').filter(Boolean).map(l => Buffer.from([l.length, ...Buffer.from(l)])), Buffer.from([0])])
const u16 = n => Buffer.from([n >> 8, n & 255])

/** zone: { 'example.test': { TXT: ['...'], MX: [[10, 'mx.example.test']] } } */
export function serve(zone, port = 0) {
  const socket = dgram.createSocket('udp4')
  socket.on('message', (q, from) => {
    const labels = []
    let i = 12
    while (q[i] !== 0) {
      labels.push(q.subarray(i + 1, i + 1 + q[i]).toString())
      i += q[i] + 1
    }
    const type = q.readUInt16BE(i + 1)
    const asked = labels.join('.').toLowerCase()
    const question = q.subarray(12, i + 5)
    const own = zone[asked]
    const data = type === 16
      ? (own?.TXT ?? []).map(t => Buffer.concat((t.match(/.{1,255}/gs) ?? ['']).map(p => Buffer.from([p.length, ...Buffer.from(p)]))))
      : type === 15 ? (own?.MX ?? []).map(([p, h]) => Buffer.concat([u16(p), name(h)])) : []
    // An alias out of the zone: the server gives the alias and nothing else, as a domain's own server does.
    const alias = own?.CNAME
    if (alias) data.splice(0, data.length, name(alias))
    const exists = own !== undefined || Object.keys(zone).some(n => n.endsWith(`.${asked}`))
    const answers = data.map(d => Buffer.concat([Buffer.from([0xc0, 12]), u16(alias ? 5 : type), u16(1), Buffer.from([0, 0, 0, 60]), u16(d.length), d]))
    const code = own?.fails ? 2 : exists ? 0 : 3
    socket.send(Buffer.concat([q.subarray(0, 2), Buffer.from([0x81, 0x80 | code]), u16(1), u16(answers.length), u16(0), u16(0), question, ...answers]), from.port, from.address)
  })
  return new Promise(done => socket.bind(port, '127.0.0.1', () => done({ at: `127.0.0.1:${socket.address().port}`, close: () => socket.close() })))
}
