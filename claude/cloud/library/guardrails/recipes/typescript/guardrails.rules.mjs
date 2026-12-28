// ESLint rule settings for the guardrail bug classes. No imports, so you can spread it into any flat config:
//
//   import guardrails from './guardrails.rules.mjs'
//   export default [{ files: ['**/*.ts'], rules: { ...guardrails } }, ...]
//
// See eslint.config.mjs next to this file for a complete config. Each message names the bug class.

const IDENTITY_HEADERS = '/^(x-forwarded-for|x-real-ip|x-forwarded-user|x-forwarded-email|x-remote-user|x-user|x-user-id|x-client-ip|forwarded)$/i'

export default {
  // Bug class: untrusted input executed. Child processes start in one reviewed module (src/run/).
  'no-restricted-imports': ['error', {
    paths: [
      { name: 'child_process', message: 'run programs through src/run (fixed program, argv array); bug class: untrusted input executed' },
      { name: 'node:child_process', message: 'run programs through src/run (fixed program, argv array); bug class: untrusted input executed' },
      { name: 'vm', message: 'never evaluate outside code (untrusted input executed)' },
      { name: 'node:vm', message: 'never evaluate outside code (untrusted input executed)' },
    ],
  }],
  'no-restricted-syntax': ['error',
    // Bug class: untrusted input executed.
    { selector: "CallExpression[callee.name='eval']", message: 'no eval (untrusted input executed)' },
    { selector: "NewExpression[callee.name='Function']", message: 'no new Function (untrusted input executed)' },
    // Bug class: identity from a spoofable field.
    { selector: `MemberExpression[computed=true][property.value=${IDENTITY_HEADERS}]`, message: 'clients can set this header: take identity from the authenticated session (spoofable identity)' },
    { selector: `CallExpression[callee.property.name=/^(get|header)$/][arguments.0.value=${IDENTITY_HEADERS}]`, message: 'clients can set this header: take identity from the authenticated session (spoofable identity)' },
    // Bug class: plaintext secrets in transit.
    { selector: "Property[key.name='rejectUnauthorized'][value.value=false]", message: 'never turn off TLS verification (plaintext secrets in transit)' },
    { selector: 'Literal[value=/^http:\\/\\/(?!localhost|127\\.0\\.0\\.1|\\[::1\\])/]', message: 'use https:// (plaintext secrets in transit)' },
    // Bug class: allowlists that fail open. An empty allowlist must deny.
    { selector: "IfStatement[test.type='BinaryExpression'][test.left.property.name='length'][test.right.value=0] ReturnStatement[argument.value=true]", message: 'an empty list must deny, not allow (fail-open allowlist)' },
    { selector: "IfStatement[test.type='UnaryExpression'][test.operator='!'][test.argument.property.name='length'] ReturnStatement[argument.value=true]", message: 'an empty list must deny, not allow (fail-open allowlist)' },
  ],
  // Bug class: unsafe file writes. One atomic writer (src/safefile) owns these.
  'no-restricted-properties': ['error',
    { object: 'fs', property: 'writeFileSync', message: 'write through src/safefile (0600, temp + rename); bug class: unsafe file writes' },
    { object: 'fs', property: 'writeFile', message: 'write through src/safefile (0600, temp + rename); bug class: unsafe file writes' },
  ],
}
