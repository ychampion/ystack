export function call(apiKey: string, cfg: { sessionToken: string; region: string }) {
  // ruleid: secret-in-output-ts
  console.log('key', apiKey)
  // ruleid: secret-in-output-ts
  console.error(`token ${cfg.sessionToken}`)
  // ok: secret-in-output-ts
  console.log('region', cfg.region)
}
