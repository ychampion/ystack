import { expect, test } from 'claude-code/testing'

import { isAudit, isNew, modelKey, oldPins, remember } from '../hooks/checkup'

test('a context-size suffix is the same model', async () => {
  expect(modelKey('claude-opus-5-6[1m]')).toBe('claude-opus-5-6')
  expect(isNew('claude-opus-5-6[1m]', ['claude-opus-5-6'])).toBe(false)
})

test('a model never seen is new; an empty name never is', async () => {
  expect(isNew('claude-fable-5-2', ['claude-opus-5-6'])).toBe(true)
  expect(isNew('', [])).toBe(false)
})

test('remember adds once', async () => {
  expect(remember('claude-opus-5-6', ['claude-opus-5-6'])).toEqual(['claude-opus-5-6'])
  expect(remember('claude-haiku-5-5', [])).toEqual(['claude-haiku-5-5'])
})

test('the audit is recognised with or without a path', async () => {
  expect(isAudit('/doctor prompt-audit')).toBe(true)
  expect(isAudit('  /doctor prompt-audit ./repo')).toBe(true)
  expect(isAudit('/doctor')).toBe(false)
  expect(isAudit('please run /doctor prompt-audit')).toBe(false)
})

test('a pin on an older model of the same family is named; anything else is not', async () => {
  expect(oldPins('claude-opus-5-6[1m]', { A: 'claude-opus-5-5', B: 'claude-opus-4-1-20250805', C: 'claude-opus-5-6', D: 'claude-sonnet-5', E: 'opus[1m]', F: undefined })).toEqual([
    'A (claude-opus-5-5)',
    'B (claude-opus-4-1-20250805)',
  ])
  expect(oldPins('opus', { A: 'claude-opus-5-5' })).toEqual([])
})
