import { createServer } from 'node:http'

const server = createServer()
// ruleid: fixed-resource-in-test-ts
server.listen(3000)
// ok: fixed-resource-in-test-ts
server.listen(0)
// ruleid: fixed-resource-in-test-ts
export const state = "/tmp/server-state"
