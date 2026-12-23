import '@fontsource-variable/saira/wdth.css'
import './style.css'
import { CELLS, COLS, ROWS, points, scoringLines } from './rules.js'
import { chooseMove } from './ai.js'
import { CODE_LENGTH, cleanCode, openRoom, randomCode } from './net.js'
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
const settings = {
  sound: saved.sound !== false,
  theme: saved.theme, // undefined until chosen: follow the system
}
function save() {
  try { localStorage.setItem('fourfold', JSON.stringify(settings)) } catch { /* private mode */ }
}

// ---------- game state ----------
let screen = 'home' // 'home' or 'game'
let kind = 'local' // 'local', 'computer' or 'online'
let level = 'medium'
let room = null // online only: { link, role, code, me, state }
let games = { x: 0, o: 0 }
let gameNo = 0 // finished games so far; the starting player swaps each time
let history = [] // [{ player, cell, gained }]
let turn = 'x'
let winner = '' // '', 'x', 'o' or 'draw'; set once the board is full
let request = 0 // id of the computer move we are waiting for; stale replies are dropped

const starter = () => (gameNo % 2 ? 'o' : 'x')
/** The player sitting at this device, or null when both are. */
const me = () => (kind === 'computer' ? 'x' : kind === 'online' ? room?.me : null)
const connected = () => kind !== 'online' || room?.state === 'connected'
const canMove = () => screen === 'game' && !winner && connected() && (!me() || turn === me())
const bitsOf = (p) => history.reduce((m, h) => (h.player === p ? m | (1 << h.cell) : m), 0)
const nameOf = (p) => (!me() ? `Player ${p.toUpperCase()}` : p === me() ? 'You' : kind === 'computer' ? 'Computer' : 'Friend')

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
    if (room?.state === 'left') return 'Your friend left the game'
    if (!connected()) return 'Connection lost. Reconnecting'
    if (!me()) return `${nameOf(turn)} to move`
    if (turn === me()) return 'Your move'
    return kind === 'computer' ? 'Computer is thinking' : 'Friend is choosing'
  }
  const [a, b] = [points(bitsOf('x')), points(bitsOf('o'))]
  if (winner === 'draw') return `Draw, ${a} each`
  const result = `${Math.max(a, b)} to ${Math.min(a, b)}`
  return winner === me() ? `You win ${result}` : `${nameOf(winner)} wins ${result}`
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
  if (winner && room?.state === 'left') return 'Your friend left the game.'
  if (winner && !connected()) return 'Connection lost. Reconnecting.'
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
  root.dataset.screen = screen
  boardEl.inert = screen === 'home'
  if (screen === 'home') return renderHome()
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
    el.setAttribute('aria-disabled', String(Boolean(p) || !canMove()))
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
  undoBtn.hidden = kind === 'online'
  nextBtn.textContent = winner ? 'Next game' : 'Restart'
  nextBtn.hidden = kind === 'online' && !winner // nobody restarts someone else's game
  nextBtn.disabled = !history.length || !connected()
  document.title = kind === 'online' && canMove() ? 'Your move · Fourfold' : TITLE
  saveRoom()
  scene?.sync({ history, lines, theme: root.dataset.theme, winner })
  refreshHighlight()
  paintChrome()
}

// ---------- moves ----------
const TITLE = document.title
const isFree = (cell) => !history.some((h) => h.cell === cell)

function placeMark(cell) {
  if (winner || !isFree(cell)) return
  const player = turn
  if (kind === 'online' && player === me()) room.link.send({ t: 'move', game: gameNo, n: history.length, cell })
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
    playEnd(winner !== 'draw' && !(me() && winner !== me()), dropMs)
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
  if (kind !== 'computer' || screen !== 'game' || winner || turn !== 'o') return
  worker ??= new Worker(new URL('./ai.worker.js', import.meta.url), { type: 'module' })
  const started = performance.now()
  worker.onmessage = ({ data }) => {
    // Let your own piece settle before the reply comes down.
    const wait = Math.max(0, 800 - (performance.now() - started))
    setTimeout(() => { if (data.id === request) placeMark(data.cell) }, wait)
  }
  worker.postMessage({ id, me: bitsOf('o'), opp: bitsOf('x'), level })
}

function canUndo() {
  if (winner || kind === 'online') return false
  return kind === 'computer' ? history.some((h) => h.player === 'x') : history.length > 0
}

function undo() {
  if (!canUndo()) return
  // Against the computer, go back to before your own last move.
  do turn = history.pop().player
  while (kind === 'computer' && turn !== 'x')
  render()
  askComputer()
}

function newGame({ fromFriend = false } = {}) {
  if (winner) gameNo++
  history = []
  winner = ''
  turn = starter()
  if (kind === 'online' && !fromFriend) room.link.send({ t: 'next', game: gameNo })
  render()
  askComputer()
}

/** Starts a fresh match of the given kind and leaves the home screen. */
function startMatch(nextKind) {
  kind = nextKind
  games = { x: 0, o: 0 }
  gameNo = 0
  winner = ''
  history = []
  turn = starter()
  openGame()
}
function openGame() {
  screen = 'game'
  clearInterval(demoTimer)
  render()
  askComputer()
}

/** Rebuilds a game from its list of cells. Returns false if the list makes no sense. */
function replay(list, number) {
  if (!Array.isArray(list) || list.length > CELLS || new Set(list).size !== list.length) return false
  if (!list.every((c) => Number.isInteger(c) && c >= 0 && c < CELLS)) return false
  gameNo = number
  winner = ''
  history = []
  turn = starter()
  for (const cell of list) {
    const before = points(bitsOf(turn))
    history.push({ player: turn, cell, gained: 0 })
    history.at(-1).gained = points(bitsOf(turn)) - before
    turn = other(turn)
  }
  if (history.length === CELLS) {
    const lead = points(bitsOf('x')) - points(bitsOf('o'))
    winner = lead > 0 ? 'x' : lead < 0 ? 'o' : 'draw'
  }
  return true
}

// ---------- online ----------
const ROOM_KEY = 'fourfold-room'
const PROBLEMS = {
  full: 'That game already has two players.',
  offline: 'Could not reach the online service. Check your internet and try again.',
}
const setHash = (code) => window.history.replaceState(null, '', code ? `#${code}` : location.pathname + location.search)
const inviteLink = () => `${location.origin}${location.pathname}#${room.code}`
const snapshot = () => ({ game: gameNo, cells: history.map((h) => h.cell), games })

function saveRoom() {
  if (kind !== 'online' || !room || room.state === 'left') return
  const { role, code, token } = room
  try { sessionStorage.setItem(ROOM_KEY, JSON.stringify({ role, code, token, ...snapshot() })) } catch { /* private mode */ }
}
function forgetRoom() {
  try { sessionStorage.removeItem(ROOM_KEY) } catch { /* private mode */ }
  setHash('')
}

function enterRoom(role, code, old = null) {
  leaveRoom()
  // An online game takes over the board, so an unfinished local one ends here.
  kind = 'online'
  winner = ''
  history = []
  games = { x: 0, o: 0 }
  gameNo = 0
  turn = 'x'
  $('#problem').textContent = ''
  const mine = { role, code, token: old?.token || randomCode(16), me: role === 'host' ? 'x' : 'o', state: 'opening', link: null }
  room = mine
  if (old && replay(old.cells, Number.isInteger(old.game) ? old.game : 0)) adoptGames(old.games)
  setHash(code)
  mine.link = openRoom({
    role, code, token: mine.token, resumed: Boolean(old), getState: snapshot,
    onState: (state, reason) => { if (room === mine) roomState(state, reason) },
    onMessage: (m) => { if (room === mine) roomMessage(m) },
  })
  keepAwake()
  if (old) openGame()
  else render()
}

function roomState(state, reason) {
  if (state === 'failed') {
    leaveRoom()
    kind = 'local'
    history = []
    winner = ''
    screen = 'home'
    render()
    $('#problem').textContent = PROBLEMS[reason] || PROBLEMS.offline
    return
  }
  room.state = state
  if (state === 'connected') {
    playPoints(2, 0)
    if (screen === 'home') return openGame()
  }
  render()
}

const isCell = (c) => Number.isInteger(c) && c >= 0 && c < CELLS
function adoptGames(g) {
  for (const p of ['x', 'o']) if (Number.isInteger(g?.[p]) && g[p] >= 0) games[p] = g[p]
}

// Messages come from another person's browser, so each is checked before use.
function roomMessage(m) {
  if (m.t === 'state') {
    // Sent every couple of seconds. Whoever is further along brings the other up to date.
    const ahead = Number.isInteger(m.game) && Array.isArray(m.cells) &&
      (m.game > gameNo || (m.game === gameNo && m.cells.length > history.length))
    if (!ahead) return
    const oneMove = m.game === gameNo && m.cells.length === history.length + 1 && turn !== me()
    if (oneMove && isCell(m.cells.at(-1))) placeMark(m.cells.at(-1))
    else if (replay(m.cells, m.game)) { adoptGames(m.games); render() }
  } else if (m.t === 'move') {
    if (m.game === gameNo && m.n === history.length && turn !== me() && isCell(m.cell)) placeMark(m.cell)
  } else if (m.t === 'next') {
    if (winner && m.game === gameNo + 1) newGame({ fromFriend: true })
  } else if (m.t === 'bye') {
    const { link } = room
    room.state = 'left'
    link.close()
    forgetRoom()
    render()
  }
}

// Keep the screen on during an online game: a sleeping phone drops the connection.
let wakeLock = null
async function keepAwake() {
  if (!room || document.hidden || wakeLock) return
  try {
    wakeLock = await navigator.wakeLock?.request('screen')
    wakeLock?.addEventListener('release', () => { wakeLock = null })
    if (!room) wakeLock?.release()
  } catch { /* not allowed, for example on low battery */ }
}
document.addEventListener('visibilitychange', keepAwake)

function leaveRoom() {
  if (!room) return
  room.link?.close()
  room = null
  wakeLock?.release()
  forgetRoom()
}

/** After a reload, or when the page was opened from an invite link. */
function resumeRoom() {
  const code = cleanCode(location.hash)
  if (code.length !== CODE_LENGTH) return
  let old = null
  try { old = JSON.parse(sessionStorage.getItem(ROOM_KEY)) } catch { /* none */ }
  if (old?.code === code && old.token) enterRoom(old.role === 'host' ? 'host' : 'guest', code, old)
  else enterRoom('guest', code)
}
addEventListener('hashchange', () => { if (cleanCode(location.hash) !== room?.code) resumeRoom() })

// ---------- home screen ----------
let demo = []
let demoTimer = 0
let demoWait = 0
function demoStep() {
  if (document.hidden) return
  if (demo.length === CELLS) {
    if (++demoWait > 3) { demo = []; demoWait = 0 }
  } else {
    const bits = (p) => demo.reduce((b, h) => (h.player === p ? b | (1 << h.cell) : b), 0)
    const p = demo.length % 2 ? 'o' : 'x'
    demo = [...demo, { player: p, cell: chooseMove(bits(p), bits(other(p)), 'medium') }]
  }
  showDemo()
}
function showDemo() {
  const bits = (p) => demo.reduce((b, h) => (h.player === p ? b | (1 << h.cell) : b), 0)
  const lines = [...scoringLines(bits('x')), ...scoringLines(bits('o'))]
  scene?.sync({ history: demo, lines, theme: root.dataset.theme, winner: '' })
}

function renderHome() {
  root.dataset.turn = root.dataset.over = ''
  document.title = TITLE
  const inLobby = Boolean(room)
  $('#menu').hidden = inLobby
  $('#lobby').hidden = !inLobby
  $('#resume').hidden = inLobby || !history.length || Boolean(winner)
  if (inLobby) {
    const host = room.role === 'host'
    $('#lobby-title').textContent = host ? 'Invite your friend' : 'Joining game'
    $('#lobby-code').textContent = room.code
    $('#lobby-note').textContent = {
      slow: 'Your internet connection is slow or dropping out. Still trying to go online.',
      waiting: 'Send them the link or the code. After sending it, come back to this page: the game starts here when they join.',
      searching: 'Looking for your friend.',
      quiet: 'Your friend is not answering yet. Ask them to open their Fourfold page and check the code matches. Still trying.',
    }[room.state] || 'Going online.'
    $('#share').hidden = !host
    $('#share').disabled = room.state !== 'waiting'
  }
  if (!demoTimer) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) while (demo.length < 15) demoStep()
    else demoTimer = setInterval(demoStep, 1500)
  }
  showDemo()
  refreshHighlight()
  paintChrome()
}

function goHome() {
  request++ // drop any computer move still on its way
  if (kind === 'online') {
    leaveRoom()
    kind = 'local'
    history = []
    winner = ''
  }
  screen = 'home'
  render()
}

let leaveTimer = 0
const homeBtn = $('#home-button')
homeBtn.addEventListener('click', () => {
  // Leaving ends the game for the other player too, so ask for a second tap.
  if (kind === 'online' && !winner && room?.state !== 'left' && !leaveTimer) {
    homeBtn.textContent = 'Leave game?'
    leaveTimer = setTimeout(() => { leaveTimer = 0; homeBtn.textContent = 'Menu' }, 3000)
    return
  }
  clearTimeout(leaveTimer)
  leaveTimer = 0
  homeBtn.textContent = 'Menu'
  goHome()
})
$('#resume').addEventListener('click', openGame)
$('#play-local').addEventListener('click', () => startMatch('local'))
for (const button of document.querySelectorAll('[data-level]')) {
  button.addEventListener('click', () => { level = button.dataset.level; startMatch('computer') })
}
$('#create').addEventListener('click', () => enterRoom('host', randomCode()))
$('#join').addEventListener('submit', (e) => {
  e.preventDefault()
  const code = cleanCode($('#code').value)
  if (code.length === CODE_LENGTH) enterRoom('guest', code)
  else $('#problem').textContent = `Codes have ${CODE_LENGTH} letters and numbers.`
})
$('#cancel').addEventListener('click', goHome)
$('#share').addEventListener('click', async () => {
  const url = inviteLink()
  const touch = matchMedia('(pointer: coarse)').matches
  try {
    if (touch && navigator.share) return await navigator.share({ title: 'Fourfold', text: 'Play Fourfold with me', url })
    await navigator.clipboard.writeText(url)
    $('#share').textContent = 'Link copied'
  } catch (error) {
    if (error.name === 'AbortError') return
    $('#share').textContent = 'Send them the code above'
  }
  setTimeout(() => { $('#share').textContent = SHARE_LABEL }, 2500)
})
const SHARE_LABEL = matchMedia('(pointer: coarse)').matches && navigator.share ? 'Share invite link' : 'Copy invite link'
$('#share').textContent = SHARE_LABEL

// ---------- pointer and keyboard ----------
let hovered = -1
function refreshHighlight() {
  if (!scene) return
  if (screen === 'home') { stageEl.style.cursor = ''; return scene.highlight(-1, null) }
  const focused = document.activeElement?.matches?.('.cell:focus-visible') ? +document.activeElement.dataset.i : -1
  const cell = hovered >= 0 ? hovered : focused
  const open = cell >= 0 && isFree(cell) && canMove()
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
  if (canMove()) placeMark(cell)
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
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || screen === 'home') return
  if (e.key === 'u') undo()
  if (e.key === 'n' && !nextBtn.hidden && !nextBtn.disabled) newGame()
})

undoBtn.addEventListener('click', undo)
nextBtn.addEventListener('click', newGame)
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
resumeRoom()
