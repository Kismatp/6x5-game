import '@fontsource-variable/saira/wdth.css'
import './style.css'
import { CELLS, COLS, ROWS, points, scoringLines } from './rules.js'
import { playEnd, playLand, playPoints, setSound } from './sound.js'

const $ = (sel) => document.querySelector(sel)
const root = document.documentElement
const boardEl = $('#board')
const stageEl = $('#stage')
const undoBtn = $('#undo')
const nextBtn = $('#next')

const MARKS = {
  x: '<path d="M24 24 76 76M76 24 24 76" fill="none" stroke="currentColor" stroke-width="19"/>',
  o: '<circle cx="50" cy="50" r="27" fill="none" stroke="currentColor" stroke-width="17"/>',
}
const other = (p) => (p === 'x' ? 'o' : 'x')
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

// ---------- saved settings ----------
const saved = (() => {
  try { return JSON.parse(localStorage.getItem('fourfold')) || {} } catch { return {} }
})()
const MODES = ['friend', 'easy', 'medium', 'hard']
const settings = {
  mode: MODES.includes(saved.mode) ? saved.mode : 'medium',
  sound: saved.sound !== false,
  theme: saved.theme, // undefined until chosen: follow the system
}
function save() {
  try { localStorage.setItem('fourfold', JSON.stringify(settings)) } catch { /* private mode */ }
}

// ---------- game state ----------
const games = { x: 0, o: 0 }
let starter = 'x'
let history = [] // [{ player, cell, gained }]
let turn = 'x'
let winner = '' // '', 'x', 'o' or 'draw'; set once the board is full
let request = 0 // id of the computer move we are waiting for; stale replies are dropped

const vsComputer = () => settings.mode !== 'friend'
const computerToMove = () => vsComputer() && turn === 'o' && !winner
const bitsOf = (p) => history.reduce((m, h) => (h.player === p ? m | (1 << h.cell) : m), 0)
const nameOf = (p) => (vsComputer() ? { x: 'You', o: 'Computer' }[p] : `Player ${p.toUpperCase()}`)

// ---------- board ----------
// Real buttons sit over the 3D tiles for keyboards and screen readers. If the
// device cannot do 3D, the same buttons become the visible board.
boardEl.innerHTML = Array.from({ length: CELLS }, (_, i) =>
  `<button type="button" class="cell" data-i="${i}" tabindex="${i ? -1 : 0}"><svg viewBox="0 0 100 100" aria-hidden="true"></svg></button>`,
).join('')
const cells = [...boardEl.querySelectorAll('.cell')]
$('.side-x .glyph').innerHTML = MARKS.x
$('.side-o .glyph').innerHTML = MARKS.o

let scene = null
let dropMs = 0
import('./scene.js').then(({ createScene, DROP_MS }) => {
  scene = createScene({
    canvas: $('#table'),
    stage: stageEl,
    onLayout: (spots) => spots.forEach(({ x, y, w, h }, i) => {
      Object.assign(cells[i].style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` })
    }),
  })
  dropMs = DROP_MS
  root.dataset.view = '3d'
  render()
}).catch((error) => {
  console.warn('3D board unavailable, using the flat one.', error)
  root.dataset.view = 'flat'
})

function statusText() {
  if (!winner) {
    if (computerToMove()) return 'Computer is thinking'
    return vsComputer() ? 'Your move' : `${nameOf(turn)} to move`
  }
  const [a, b] = [points(bitsOf('x')), points(bitsOf('o'))]
  if (winner === 'draw') return `Draw, ${a} each`
  const result = `${Math.max(a, b)} to ${Math.min(a, b)}`
  return vsComputer() && winner === 'x' ? `You win ${result}` : `${nameOf(winner)} wins ${result}`
}

const linesThrough = ({ player, cell }) => scoringLines(bitsOf(player)).filter((l) => l.cells.includes(cell))

/** How a player's points add up, one row per line length. */
function tally(player) {
  const byLength = new Map()
  for (const { cells: { length } } of scoringLines(bitsOf(player))) byLength.set(length, (byLength.get(length) || 0) + 1)
  return [...byLength].sort(([a], [b]) => a - b).map(([length, n]) =>
    `<li><span>${length} in a row${n > 1 ? ` × ${n}` : ''}</span> <b>${n * (length - 2)}</b></li>`).join('')
}

function detailText() {
  const last = history.at(-1)
  const parts = []
  if (last?.gained) {
    const made = [...new Set(linesThrough(last).map((l) => l.cells.length))].sort().join(' and ')
    parts.push(`${nameOf(last.player)} +${last.gained}, ${made} in a row.`)
  }
  if (!winner) parts.push(history.length ? `${plural(CELLS - history.length, 'box').replace('boxs', 'boxes')} left` : 'Whoever starts swaps each game')
  return parts.join(' ')
}

function render() {
  const owner = new Map(history.map((h) => [h.cell, h.player]))
  const lines = [...scoringLines(bitsOf('x')), ...scoringLines(bitsOf('o'))]
  const inLine = new Set(lines.flatMap((l) => l.cells))
  cells.forEach((el, i) => {
    const p = owner.get(i) || ''
    if ((el.dataset.mark || '') !== p) {
      el.dataset.mark = p
      el.firstElementChild.innerHTML = p ? MARKS[p] : ''
    }
    el.classList.toggle('scored', inLine.has(i))
    el.setAttribute('aria-label', `Row ${Math.floor(i / COLS) + 1}, column ${(i % COLS) + 1}, ${p ? p.toUpperCase() : 'empty'}`)
    el.setAttribute('aria-disabled', String(Boolean(p || winner || computerToMove())))
  })

  root.dataset.turn = winner ? '' : turn
  root.dataset.over = winner
  for (const p of ['x', 'o']) {
    $(`#score-${p}`).textContent = points(bitsOf(p))
    $(`#tally-${p}`).innerHTML = tally(p)
    $(`#name-${p}`).textContent = nameOf(p)
    $(`#games-${p}`).textContent = plural(games[p], 'win')
  }
  $('#status').textContent = statusText()
  $('#detail').textContent = detailText()
  undoBtn.disabled = !canUndo()
  nextBtn.textContent = winner ? 'Next game' : 'Restart'
  nextBtn.disabled = !history.length
  scene?.sync({ history, lines, theme: root.dataset.theme, winner })
  refreshHighlight()
  paintChrome()
}

// ---------- moves ----------
const isFree = (cell) => !history.some((h) => h.cell === cell)

function placeMark(cell) {
  if (winner || !isFree(cell)) return
  const player = turn
  const before = points(bitsOf(player))
  history.push({ player, cell, gained: 0 })
  const gained = points(bitsOf(player)) - before
  history.at(-1).gained = gained
  playLand(player, dropMs)
  if (gained) {
    playPoints(gained, dropMs)
    showGain(cell, player, gained)
  }
  if (history.length === CELLS) {
    const lead = points(bitsOf('x')) - points(bitsOf('o'))
    winner = lead > 0 ? 'x' : lead < 0 ? 'o' : 'draw'
    if (lead) games[winner]++
    playEnd(winner !== 'draw' && !(vsComputer() && winner === 'o'), dropMs)
  } else {
    turn = other(player)
  }
  navigator.vibrate?.(gained ? [10, 40, 20] : 8)
  render()
  askComputer()
}

function showGain(cell, player, gained) {
  const tag = document.createElement('span')
  tag.className = `gain gain-${player}`
  tag.setAttribute('aria-hidden', 'true')
  tag.innerHTML = `+${gained}` + linesThrough({ player, cell }).map((l) => `<small>${l.cells.length} in a row = ${l.points}</small>`).join('')
  // Keep the label on screen when the piece is near an edge.
  const middle = cells[cell].offsetLeft + cells[cell].offsetWidth / 2
  tag.style.left = `${Math.min(Math.max(middle, 62), stageEl.clientWidth - 62)}px`
  tag.style.top = `${cells[cell].offsetTop + cells[cell].offsetHeight / 2}px`
  tag.style.animationDelay = `${dropMs + 80}ms`
  tag.addEventListener('animationend', () => tag.remove())
  stageEl.append(tag)
}

let worker
function askComputer() {
  const id = ++request
  if (!computerToMove()) return
  worker ??= new Worker(new URL('./ai.worker.js', import.meta.url), { type: 'module' })
  const started = performance.now()
  worker.onmessage = ({ data }) => {
    // Let your own piece settle before the reply comes down.
    const wait = Math.max(0, 800 - (performance.now() - started))
    setTimeout(() => { if (data.id === request) placeMark(data.cell) }, wait)
  }
  worker.postMessage({ id, me: bitsOf('o'), opp: bitsOf('x'), level: settings.mode })
}

function canUndo() {
  if (winner) return false
  return vsComputer() ? history.some((h) => h.player === 'x') : history.length > 0
}

function undo() {
  if (!canUndo()) return
  // Against the computer, go back to before your own last move.
  do turn = history.pop().player
  while (vsComputer() && turn !== 'x')
  render()
  askComputer()
}

function newGame() {
  if (winner) starter = other(starter)
  history = []
  winner = ''
  turn = starter
  render()
  askComputer()
}

function setMode(mode) {
  settings.mode = mode
  save()
  games.x = games.o = 0
  winner = ''
  starter = 'x'
  newGame()
}

// ---------- pointer and keyboard ----------
let hovered = -1
function refreshHighlight() {
  if (!scene) return
  const focused = document.activeElement?.matches?.('.cell:focus-visible') ? +document.activeElement.dataset.i : -1
  const cell = hovered >= 0 ? hovered : focused
  const open = cell >= 0 && isFree(cell) && !winner && !computerToMove()
  // A focused cell stays lit even when taken, so keyboard players keep their place.
  scene.highlight(open || cell === focused ? cell : -1, open ? turn : null)
  stageEl.style.cursor = open && hovered >= 0 ? 'pointer' : ''
}
stageEl.addEventListener('pointermove', (e) => {
  if (!scene || e.pointerType === 'touch') return
  const cell = scene.pick(e.clientX, e.clientY)
  if (cell !== hovered) { hovered = cell; refreshHighlight() }
})
stageEl.addEventListener('pointerleave', () => { hovered = -1; refreshHighlight() })

stageEl.addEventListener('click', (e) => {
  // Keyboard and screen-reader clicks land on a button; pointer clicks go through the 3D view.
  const button = e.target.closest('.cell')
  const cell = button ? +button.dataset.i : scene ? scene.pick(e.clientX, e.clientY) : -1
  if (cell < 0) return
  setTabStop(cell)
  if (!computerToMove()) placeMark(cell)
})

function setTabStop(i) { cells.forEach((el, n) => { el.tabIndex = n === i ? 0 : -1 }) }
boardEl.addEventListener('keydown', (e) => {
  const step = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[e.key]
  const from = e.target.closest('.cell')
  if (!step || !from) return
  e.preventDefault()
  const i = +from.dataset.i
  const r = (Math.floor(i / COLS) + step[0] + ROWS) % ROWS
  const c = ((i % COLS) + step[1] + COLS) % COLS
  hovered = -1
  setTabStop(r * COLS + c)
  cells[r * COLS + c].focus()
})
boardEl.addEventListener('focusin', refreshHighlight)
boardEl.addEventListener('focusout', () => setTimeout(refreshHighlight))
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return
  if (e.key === 'u') undo()
  if (e.key === 'n' && history.length) newGame()
})

undoBtn.addEventListener('click', undo)
nextBtn.addEventListener('click', newGame)
for (const input of document.querySelectorAll('[name=mode]')) {
  input.checked = input.value === settings.mode
  input.addEventListener('change', () => setMode(input.value))
}

// ---------- page chrome ----------
function paintChrome() {
  $('#sound').textContent = settings.sound ? 'Sound on' : 'Sound off'
  $('#theme').textContent = root.dataset.theme === 'dark' ? 'Light mode' : 'Dark mode'
  $('meta[name=theme-color]').content = getComputedStyle(root).getPropertyValue('--page').trim()
}
$('#sound').addEventListener('click', () => {
  settings.sound = !settings.sound
  setSound(settings.sound)
  save()
  paintChrome()
  playLand('o', 0)
})
$('#theme').addEventListener('click', () => {
  settings.theme = root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark'
  save()
  render()
})
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
  if (settings.theme) return
  root.dataset.theme = e.matches ? 'dark' : 'light'
  render()
})

setSound(settings.sound)
render()
