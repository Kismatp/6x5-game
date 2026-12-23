// Online rooms: who is here, who has left, and keeping both boards the same.
// Each side repeats its full game every couple of seconds, so a lost message or
// a phone that was asleep repairs itself without anyone doing anything.
import { openBus } from './bus.js'

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789' // no I, L, O, 0 or 1: easy to read aloud
export const CODE_LENGTH = 5

export const randomCode = (n = CODE_LENGTH) =>
  Array.from(crypto.getRandomValues(new Uint32Array(n)), (v) => LETTERS[v % LETTERS.length]).join('')
export const cleanCode = (text) =>
  [...String(text).toUpperCase()].filter((c) => LETTERS.includes(c)).join('').slice(0, CODE_LENGTH)

/**
 * Opens a room (role 'host') or enters one (role 'guest').
 * onState receives:
 *   'slow'       still not online after a few seconds; keeps trying
 *   'waiting'    host: room is open, nobody here yet
 *   'searching'  guest: online, looking for the host
 *   'quiet'      guest: the host has not answered for a while; still trying
 *   'connected'
 *   'lost'       the other player went silent; reconnects by itself
 *   'failed'     with a reason: 'offline' or 'full'
 */
export function openRoom({
  role, code, token, resumed = false, getState, onState, onMessage,
  makeBus = openBus, beatMs = 2000, silentMs = 16000, quietMs = 9000, slowMs = 8000, offlineMs = 60000,
}) {
  const startedAt = Date.now()
  let partner = null // token of the other player
  let met = resumed // have the two been connected before?
  let linked = false
  let heardAt = 0
  let upAt = 0
  let quiet = false
  let slow = false
  let over = false
  let serial = 0
  const seen = new Set() // the same message arrives once per server

  const post = (m) => bus.publish(JSON.stringify({ ...m, role, from: token, id: `${token}${startedAt}-${serial++}` }))
  const beat = () => post({ t: 'state', with: partner, ...getState() })

  const bus = makeBus(`fourfold-6x5/2/${code}`, {
    onUp() {
      if (over) return
      if (!upAt) {
        upAt = Date.now()
        onState(met ? 'lost' : role === 'host' ? 'waiting' : 'searching')
      }
      if (!over) beat()
    },
    onText(raw) {
      if (over || raw.length > 2000) return
      let m
      try { m = JSON.parse(raw) } catch { return }
      if (!m || typeof m !== 'object' || typeof m.from !== 'string' || m.role === role || seen.has(m.id)) return
      seen.add(m.id)
      if (seen.size > 400) seen.delete(seen.values().next().value)

      if (role === 'host') {
        if (m.t === 'full') return
        if (partner && m.from !== partner) {
          // The seat is only free again once its player has gone silent.
          if (Date.now() - heardAt < silentMs) return post({ t: 'full', to: m.from })
          linked = false
        }
        if (m.t === 'bye' && m.from !== partner) return
        partner = m.from
      } else {
        if (m.t === 'full') { if (m.to === token && !linked) fail('full'); return }
        // The host names its guest in every message; until that is us, we are not in.
        if (m.with !== token) return
        partner = m.from
      }
      heardAt = Date.now()
      if (!linked) {
        linked = met = true
        beat() // answer at once, so the other side connects without waiting
        onState('connected')
      }
      if (!over) onMessage(m)
    },
  })

  function tick() {
    if (over) return
    const now = Date.now()
    bus.check()
    if (linked && now - heardAt > silentMs) { linked = false; onState('lost') }
    if (!upAt && !met) {
      if (now - startedAt > offlineMs) return fail('offline')
      if (!slow && now - startedAt > slowMs) { slow = true; onState('slow') }
    }
    if (role === 'guest' && upAt && !met && !quiet && now - upAt > quietMs) { quiet = true; onState('quiet') }
    if (!over) beat()
  }
  const timer = setInterval(tick, beatMs)

  // Phones freeze pages in the background; catch up the moment we are back.
  const wake = () => { if (!over && !globalThis.document?.hidden) { bus.check(true); tick() } }
  globalThis.document?.addEventListener('visibilitychange', wake)
  globalThis.window?.addEventListener('online', wake)

  function stop() {
    over = true
    clearInterval(timer)
    globalThis.document?.removeEventListener('visibilitychange', wake)
    globalThis.window?.removeEventListener('online', wake)
  }
  function fail(reason) {
    stop()
    bus.close()
    onState('failed', reason)
  }

  return {
    send: (m) => { if (!over) post({ ...m, with: partner }) },
    close: () => {
      if (over) return
      if (partner) post({ t: 'bye', with: partner })
      stop()
      setTimeout(() => bus.close(), 400) // let the goodbye leave first
    },
  }
}
