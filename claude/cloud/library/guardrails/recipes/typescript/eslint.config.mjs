// A complete flat config using the guardrail rules. Needs: bun add -d eslint typescript-eslint typescript
import tseslint from 'typescript-eslint'
import guardrails from './guardrails.rules.mjs'

export default [
  {
    files: ['**/*.ts', '**/*.tsx', '**/*.mts'],
    languageOptions: { parser: tseslint.parser },
    rules: { ...guardrails },
  },
  // The reviewed choke points: the only places allowed to do what the rules above ban.
  { files: ['src/run/**'], rules: { 'no-restricted-imports': 'off' } },
  { files: ['src/safefile/**'], rules: { 'no-restricted-properties': 'off' } },
]
