import test from 'node:test'
import assert from 'node:assert/strict'
import { FULL, THREES, points, scoringLines } from '../src/rules.js'

const bits = (...cells) => cells.reduce((m, c) => m | (1 << c), 0)

test('there are 62 groups of three', () => assert.equal(THREES.length, 62))

test('three scores 1, four scores 2, in every direction', () => {
  assert.equal(points(bits(0, 1)), 0)
  assert.equal(points(bits(0, 1, 2)), 1)
  assert.equal(points(bits(0, 1, 2, 3)), 2)
  assert.equal(points(bits(5, 11, 17)), 1)
  assert.equal(points(bits(0, 7, 14, 21)), 2)
  assert.equal(points(bits(5, 10, 15)), 1)
})

test('lines do not wrap from one row to the next', () => {
  assert.equal(points(bits(4, 5, 6, 7)), 0)
  assert.equal(scoringLines(bits(4, 5, 6)).length, 0)
})

test('crossing lines both count', () => {
  assert.equal(points(bits(0, 1, 2, 6, 12)), 2)
})

test('listed lines always add up to the points total', () => {
  for (let i = 0; i < 3000; i++) {
    const b = Math.floor(Math.random() * (FULL + 1))
    assert.equal(scoringLines(b).reduce((n, l) => n + l.points, 0), points(b))
  }
})

test('a real finished game: the five counts 3, fours 2, threes 1', () => {
  const board = ['XXXOOO', 'OXXOOX', 'XOXOXO', 'OOOXOO', 'XXXOXX'].join('')
  const of = (p) => bits(...[...board].flatMap((c, i) => (c === p ? [i] : [])))
  const lengths = (p) => scoringLines(of(p)).map((l) => l.cells.length).sort().join('')
  assert.equal(lengths('X'), '333345')
  assert.equal(lengths('O'), '3333344')
  assert.equal(points(of('X')), 9)
  assert.equal(points(of('O')), 9)
})
