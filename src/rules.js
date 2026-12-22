// Board geometry and rules. A position is two 30-bit integers, one per player:
// bit (row * COLS + col) is set when that player owns the cell.

export const COLS = 6
export const ROWS = 5
export const CELLS = COLS * ROWS
export const FULL = 2 ** CELLS - 1

const DIRECTIONS = [[0, 1], [1, 0], [1, 1], [1, -1]]
const has = (bits, r, c) =>
  r >= 0 && r < ROWS && c >= 0 && c < COLS && (bits & (1 << (r * COLS + c))) !== 0

/** Every group of three neighbouring cells in a line, as bit masks. */
export const THREES = []
for (let r = 0; r < ROWS; r++) {
  for (let c = 0; c < COLS; c++) {
    for (const [dr, dc] of DIRECTIONS) {
      const endR = r + dr * 2
      const endC = c + dc * 2
      if (endR >= ROWS || endC >= COLS || endC < 0) continue
      THREES.push([0, 1, 2].reduce((m, i) => m | (1 << ((r + dr * i) * COLS + c + dc * i)), 0))
    }
  }
}

/**
 * Lines that score: three in a row is 1 point, four is 2, and each further
 * cell adds one. Returns [{ cells, points }], each line at its full length.
 */
export function scoringLines(bits) {
  const lines = []
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (!has(bits, r, c)) continue
      for (const [dr, dc] of DIRECTIONS) {
        if (has(bits, r - dr, c - dc)) continue // not the start of this line
        const cells = []
        for (let i = 0; has(bits, r + dr * i, c + dc * i); i++) cells.push((r + dr * i) * COLS + c + dc * i)
        if (cells.length >= 3) lines.push({ cells, points: cells.length - 2 })
      }
    }
  }
  return lines
}

/** Total points. A line of n holds n - 2 groups of three, so counting those is enough. */
export function points(bits) {
  let total = 0
  for (const m of THREES) if ((bits & m) === m) total++
  return total
}
