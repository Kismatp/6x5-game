import test from 'node:test'
import assert from 'node:assert/strict'
import { margin } from './play.js'

test('hard outscores medium', (t) => {
  const m = margin('hard', 'medium', 20)
  t.diagnostic(JSON.stringify(m))
  assert.ok(m.average > 0)
})
