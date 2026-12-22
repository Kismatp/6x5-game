import { CELLS, points } from '../src/rules.js'
import { chooseMove } from '../src/ai.js'

/** Plays a full game and returns the first player's points minus the second's. */
export function play(first, second, ms = 40) {
  const side = [0, 0]
  for (let turn = 0; turn < CELLS; turn++) {
    const p = turn % 2
    const cell = chooseMove(side[p], side[1 - p], p ? second : first, ms)
    if (!(cell >= 0 && cell < CELLS) || (side[0] | side[1]) & (1 << cell)) throw Error(`illegal move ${cell}`)
    side[p] |= 1 << cell
  }
  return points(side[0]) - points(side[1])
}

/** Average margin for a over b, taking turns to start. */
export function margin(a, b, games) {
  let total = 0
  let wins = 0
  for (let i = 0; i < games; i++) {
    const d = i % 2 ? -play(b, a) : play(a, b)
    total += d
    if (d > 0) wins++
  }
  return { average: total / games, wins, games }
}
