import test from 'node:test'
import assert from 'node:assert/strict'
import { margin } from './play.js'

test('medium outscores easy', (t) => {
  const m = margin('medium', 'easy', 60)
  t.diagnostic(JSON.stringify(m))
  assert.ok(m.average > 0)
})
