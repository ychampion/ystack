// ruleid: plaintext-url
export const endpoint = "http://api.example.com/v1"
// ok: plaintext-url
export const local = "http://localhost:3000"
// ruleid: tls-verification-off-ts
export const agent = { keepAlive: true, rejectUnauthorized: false }
// ok: tls-verification-off-ts
export const agentOk = { keepAlive: true, rejectUnauthorized: true }
