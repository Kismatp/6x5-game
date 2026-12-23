// Online play: the two browsers talk directly over WebRTC. PeerJS's free public
// server only introduces them, using the room code. No game data is stored anywhere.

const PREFIX = 'fourfold-6x5-'
const VERSION = 1
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789' // no I, L, O, 0 or 1: easy to read aloud
export const CODE_LENGTH = 5

export const randomCode = (n = CODE_LENGTH) =>
  Array.from(crypto.getRandomValues(new Uint32Array(n)), (v) => LETTERS[v % LETTERS.length]).join('')
export const cleanCode = (text) =>
  [...String(text).toUpperCase()].filter((c) => LETTERS.includes(c)).join('').slice(0, CODE_LENGTH)

/**
 * Opens a room (role 'host') or enters one (role 'guest'), and keeps it alive.
 * onState receives: 'waiting' (host, nobody here yet), 'connected', 'lost'
 * (dropped, retrying by itself) or 'failed' with a reason.
 */
export function openRoom({ role, code, token, resumed = false, onState, onMessage }) {
  let peer = null
  let conn = null
  let guest = null // token of the player holding the second seat
  let lastHeard = 0
  let met = resumed // have the two players been connected before?
  let over = false
  let idTries = 0
  const timers = new Set()
  const later = (fn, ms) => {
    const t = setTimeout(() => { timers.delete(t); if (!over) fn() }, ms)
    timers.add(t)
  }

  function finish() {
    over = true
    timers.forEach(clearTimeout)
    clearInterval(heartbeat)
    peer?.destroy()
  }
  function fail(reason) {
    if (over) return
    finish()
    onState('failed', reason)
  }

  async function start() {
    let Peer
    try { ({ Peer } = await import('peerjs')) } catch { return fail('offline') }
    if (over) return
    if (!Peer) return fail('unsupported')
    const mine = role === 'host' ? new Peer(PREFIX + code, { debug: 0 }) : new Peer({ debug: 0 })
    peer = mine
    let opened = false
    later(() => { if (!opened && peer === mine) { met ? restart() : fail('offline') } }, 15000)
    mine.on('open', () => {
      opened = true
      if (role === 'guest') { if (!conn) dial() } else if (!conn) onState(met ? 'lost' : 'waiting')
    })
    mine.on('connection', (c) => (role === 'host' ? seat(c) : c.close()))
    mine.on('disconnected', () => later(() => {
      if (peer === mine && !mine.destroyed && mine.disconnected) mine.reconnect()
    }, 2000))
    mine.on('error', ({ type }) => {
      if (over || peer !== mine) return
      if (type === 'peer-unavailable') return met ? drop() : fail('not-found')
      if (type === 'browser-incompatible') return fail('unsupported')
      if (type === 'unavailable-id') {
        // After a reload the server may hold our old seat for a little while.
        return met && ++idTries < 20 ? later(restart, 3000) : fail('code-taken')
      }
      if (!opened) return met ? later(restart, 3000) : fail('offline')
      if (mine.destroyed) later(restart, 2000)
    })
  }
  function restart() {
    const old = peer
    peer = null
    old?.destroy()
    start()
  }

  function dial() {
    if (conn || !peer) return
    if (peer.destroyed) return restart()
    if (peer.disconnected) { peer.reconnect(); return later(dial, 2500) }
    const c = peer.connect(PREFIX + code, { reliable: true, metadata: { token, version: VERSION } })
    if (!c) return later(dial, 2500)
    wire(c)
    later(() => { if (conn === c && !c.open) { met ? drop() : fail('blocked') } }, 20000)
  }

  function seat(c) {
    const id = c.metadata?.token
    if (c.metadata?.version !== VERSION || (conn?.open && id !== guest)) {
      c.on('open', () => { c.send({ t: 'full' }); setTimeout(() => c.close(), 800) })
      return
    }
    guest = id
    const old = conn
    wire(c)
    old?.close()
  }

  function wire(c) {
    conn = c
    c.on('open', () => {
      if (c !== conn || over) return
      met = true
      lastHeard = Date.now()
      onState('connected')
    })
    c.on('data', (m) => {
      if (c !== conn || over || !m || typeof m !== 'object') return
      lastHeard = Date.now()
      if (m.t === 'full') fail('full')
      else if (m.t !== 'ping') onMessage(m)
    })
    c.on('close', () => { if (c === conn) drop() })
    c.on('error', () => { if (c === conn) drop() })
  }
  function drop() {
    if (over) return
    const old = conn
    conn = null
    old?.close()
    if (met) onState('lost')
    if (role === 'guest') later(dial, 2500)
  }

  // A vanished phone does not say goodbye, so silence counts as leaving.
  const heartbeat = setInterval(() => {
    if (!conn?.open) return
    conn.send({ t: 'ping' })
    if (Date.now() - lastHeard > 9000) drop()
  }, 2000)

  start()
  return {
    send: (m) => { if (conn?.open) conn.send(m) },
    close: () => {
      if (over) return
      if (conn?.open) conn.send({ t: 'bye' })
      over = true
      timers.forEach(clearTimeout)
      clearInterval(heartbeat)
      setTimeout(() => peer?.destroy(), 300) // let the goodbye leave first
    },
  }
}
