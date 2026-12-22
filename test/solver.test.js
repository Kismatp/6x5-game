import test from 'node:test'
import assert from 'node:assert/strict'
import { CELLS, FULL, points } from '../src/rules.js'
import { think } from '../src/ai.js'

// Plain exhaustive search with none of the shortcuts, to check the real one against.
function brute(me, opp) {
  if ((me | opp) === FULL) return points(me) - points(opp)
  let best = -Infinity
  for (let c = 0; c < CELLS; c++) {
    if ((me | opp) & (1 << c)) continue
    best = Math.max(best, -brute(opp, me | (1 << c)))
  }
  return best
}

test('endgames are solved exactly', () => {
  for (let n = 0; n < 25; n++) {
    const order = [...Array(CELLS).keys()].sort(() => Math.random() - 0.5).slice(0, 24)
    const side = [0, 0]
    order.forEach((c, i) => { side[i % 2] |= 1 << c })
    const { score, depth } = think(...side, { ms: 5000 })
    assert.equal(depth, 6)
    assert.equal(points(side[0]) - points(side[1]) + score / 100, brute(...side))
  }
})
