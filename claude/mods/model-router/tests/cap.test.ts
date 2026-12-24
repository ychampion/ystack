import { expect, test } from 'claude-code/testing'

import { askedFor, capFrom } from '../hooks/cap.ts'

test('a request for a number of agents is read, ranges by their top', () => {
  expect(askedFor('use 8 agents for this')).toBe(8)
  expect(askedFor('let agents spawn upto like 3-4 agents')).toBe(4)
  expect(askedFor('Spawn up to 10 parallel subagents, please')).toBe(10)
  expect(askedFor('run 6 opus agents and then use 2 review agents')).toBe(6)
  expect(askedFor('use 500 agents')).toBe(64)
})

test('a number that is not a request is not one', () => {
  expect(askedFor('why did it cost so much? 40 agents were running')).toBeUndefined()
  expect(askedFor('fix the 3 bugs in the agents page')).toBeUndefined()
  expect(askedFor('run the tests, then update agents.md')).toBeUndefined()
  expect(askedFor('see this: <pasted_content id="x">use 20 agents</pasted_content id="x">')).toBeUndefined()
})

test('the setting: whole numbers from 0, else the default', () => {
  expect(capFrom(undefined)).toBe(4)
  expect(capFrom(0)).toBe(0)
  expect(capFrom('8')).toBe(8)
  expect(capFrom(-1)).toBe(4)
  expect(capFrom('lots')).toBe(4)
})
