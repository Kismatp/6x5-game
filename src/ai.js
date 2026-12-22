// Computer opponent. The game is about points, so this searches for the best
// final points difference: iterative-deepening alpha-beta over bitboards.
import { CELLS, FULL, THREES } from './rules.js'

const POINT = 100
const LEVEL_MS = 700

// For each cell, the other two cells of every group of three through it.
const PAIRS = Array.from({ length: CELLS }, (_, i) =>
  THREES.filter((m) => m & (1 << i)).map((m) => m & ~(1 << i)))

const cellOf = (bit) => 31 - Math.clz32(bit)
const several = (n) => (n & (n - 1)) !== 0
function count(n) {
  let c = 0
  for (; n; n &= n - 1) c++
  return c
}

/** Points gained by playing this cell. */
function gain(mine, cell) {
  let n = 0
  for (const p of PAIRS[cell]) if ((mine & p) === p) n++
  return n
}

// Transposition table. Scores are "points still to come", so they do not depend
// on how the position was reached. Both boards are stored: no false hits.
const TT_BITS = 20
const TT_SIZE = 1 << TT_BITS
const ttMe = new Int32Array(TT_SIZE).fill(-1)
const ttOpp = new Int32Array(TT_SIZE)
const ttScore = new Int32Array(TT_SIZE)
const ttDepth = new Int8Array(TT_SIZE)
const ttFlag = new Int8Array(TT_SIZE) // 0 exact, 1 lower bound, 2 upper bound
const ttMove = new Int8Array(TT_SIZE)
const slot = (me, opp) =>
  (Math.imul(me, 0x9e3779b1) ^ Math.imul(opp, 0x85ebca6b)) >>> (32 - TT_BITS)

const OUT_OF_TIME = Symbol('out of time')
let deadline = Infinity
let nodes = 0

/** Free cells, most promising first: points taken, points denied, then potential. */
function orderedMoves(me, opp, first = -1) {
  const list = []
  for (let free = FULL & ~(me | opp); free; free &= free - 1) {
    const cell = cellOf(free & -free)
    let value = cell === first ? 1e6 : 0
    for (const p of PAIRS[cell]) {
      const a = me & p
      const b = opp & p
      if (a && b) continue
      if (a) value += a === p ? 100 : 12
      else if (b) value += b === p ? 95 : 10
      else value += 2
    }
    list.push({ cell, value })
  }
  return list.sort((p, q) => q.value - p.value)
}

/** Estimate of points still to come, for the side about to move. */
function estimate(me, opp) {
  let score = 0
  let hot = 0
  for (const m of THREES) {
    const a = me & m
    const b = opp & m
    if (a === m || b === m || (a && b)) continue
    if (a) { if (several(a)) { score += 45; hot = 1 } else score += 8 }
    else if (b) { if (several(b)) { score -= 45; hot = 1 } else score -= 8 }
  }
  return score + (hot ? 35 : 8)
}

function search(me, opp, depth, alpha, beta) {
  if ((++nodes & 1023) === 0 && performance.now() > deadline) throw OUT_OF_TIME
  if ((me | opp) === FULL) return 0
  if (depth === 0) return estimate(me, opp)

  const i = slot(me, opp)
  let hint = -1
  if (ttMe[i] === me && ttOpp[i] === opp) {
    hint = ttMove[i]
    if (ttDepth[i] >= depth) {
      const s = ttScore[i]
      if (ttFlag[i] === 0 || (ttFlag[i] === 1 && s >= beta) || (ttFlag[i] === 2 && s <= alpha)) return s
    }
  }

  const alpha0 = alpha
  let best = -Infinity
  let bestCell = -1
  for (const { cell } of orderedMoves(me, opp, hint)) {
    const g = gain(me, cell) * POINT
    const s = g - search(opp, me | (1 << cell), depth - 1, g - beta, g - alpha)
    if (s > best) { best = s; bestCell = cell }
    if (s > alpha) alpha = s
    if (alpha >= beta) break
  }
  ttMe[i] = me
  ttOpp[i] = opp
  ttDepth[i] = depth
  ttMove[i] = bestCell
  ttFlag[i] = best >= beta ? 1 : best <= alpha0 ? 2 : 0
  ttScore[i] = best
  return best
}

/** Returns { cell, score, depth }. Once depth reaches the free cells, it is exact. */
export function think(me, opp, { maxDepth = CELLS, ms = LEVEL_MS } = {}) {
  deadline = performance.now() + ms
  nodes = 0
  let moves = orderedMoves(me, opp)
  let result = { cell: moves[0].cell, score: 0, depth: 0 }
  try {
    for (let depth = 1; depth <= Math.min(maxDepth, moves.length); depth++) {
      let alpha = -Infinity
      let best = moves[0]
      for (const move of moves) {
        const g = gain(me, move.cell) * POINT
        const s = g - search(opp, me | (1 << move.cell), depth - 1, -Infinity, g - alpha)
        if (s > alpha) { alpha = s; best = move }
      }
      result = { cell: best.cell, score: alpha, depth }
      moves = [best, ...moves.filter((m) => m !== best)]
    }
  } catch (e) {
    if (e !== OUT_OF_TIME) throw e
  }
  return result
}

const pick = (list) => list[Math.floor(Math.random() * list.length)]

export function chooseMove(me, opp, level, ms = LEVEL_MS) {
  // Vary the first move so games do not all start alike.
  if (count(me | opp) === 0) return pick([8, 9, 14, 15, 20, 21])
  if (level === 'hard') return think(me, opp, { ms }).cell

  const moves = orderedMoves(me, opp)
  if (level === 'medium') {
    // Takes and blocks points it can see, but does not plan, and sometimes drifts.
    return (Math.random() < 0.3 ? pick(moves.slice(0, 8)) : moves[0]).cell
  }
  // Easy: notices points about half the time, otherwise plays loosely.
  if (Math.random() < 0.5) return moves[0].cell
  return pick(moves).cell
}
