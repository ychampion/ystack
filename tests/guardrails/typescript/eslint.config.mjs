// The recipe's eslint.config.mjs, pointed at the recipe's rules file (this folder holds the node_modules).
import tseslint from 'typescript-eslint'
import guardrails from '../../../skills/guardrails/recipes/typescript/guardrails.rules.mjs'

export default [
  {
    files: ['**/*.ts'],
    languageOptions: { parser: tseslint.parser },
    rules: { ...guardrails },
  },
]
