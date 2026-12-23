import test from 'node:test'
import assert from 'node:assert/strict'
import { packet, publishPacket, readPackets, readPublish } from '../src/bus.js'
import { openRoom } from '../src/net.js'

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

test('packets survive being split and joined', () => {
  const long = 'é'.repeat(300)
  const bytes = new Uint8Array([...packet(0x90, [0, 1, 0]), ...publishPacket('room', long), ...publishPacket('room', 'b')])
  let rest = new Uint8Array()
  const got = []
  for (let i = 0; i < bytes.length; i += 7) {
    const read = readPackets(new Uint8Array([...rest, ...bytes.slice(i, i + 7)]))
    rest = read.rest
    got.push(...read.packets.map((p) => (p.type === 3 ? readPublish(p) : p.type)))
  }
  assert.deepEqual(got, [9, long, 'b'])
})

/** In-memory channel that can lose messages and delivers each one twice. */
function network(loss) {
  const buses = new Set()
  return (_topic, { onText, onUp }) => {
    const bus = {
      deaf: false,
      publish(raw) {
        if (bus.deaf) return
        for (const b of buses) for (let i = 0; i < 2; i++) if (Math.random() >= loss) setTimeout(() => { if (!b.deaf) b.onText(raw) }, Math.random() * 6)
      },
      onText, check() {}, close: () => buses.delete(bus),
    }
    buses.add(bus)
    setTimeout(onUp, 1)
    return bus
  }
}
function player(makeBus, role, token) {
  const p = { states: [], cells: [], messages: [] }
  p.room = openRoom({
    role, token, code: 'TEST5', beatMs: 20, silentMs: 300, quietMs: 100, offlineMs: 400,
    makeBus: (...a) => (p.bus = makeBus(...a)),
    getState: () => ({ game: 0, cells: p.cells, games: {} }),
    onState: (s, why) => p.states.push(why ? `${s}:${why}` : s),
    onMessage: (m) => { p.messages.push(m.t); if (m.t === 'state' && m.cells.length > p.cells.length) p.cells = m.cells },
  })
  return p
}

test('players meet and stay in step even when most messages are lost', async () => {
  const net = network(0.6)
  const host = player(net, 'host', 'H')
  const guest = player(net, 'guest', 'G')
  await wait(300)
  for (let i = 0; i < 6; i++) {
    const [a, b] = i % 2 ? [guest, host] : [host, guest]
    a.cells = [...a.cells, i]
    await wait(200)
    assert.deepEqual(b.cells, a.cells)
  }
  host.room.close()
  guest.room.close()
})

test('a guest who arrives first waits, then connects; a third is refused', async () => {
  const net = network(0)
  const guest = player(net, 'guest', 'G')
  await wait(180)
  assert.deepEqual(guest.states, ['searching', 'quiet'])
  const host = player(net, 'host', 'H')
  await wait(100)
  assert.equal(guest.states.at(-1), 'connected')
  const third = player(net, 'guest', 'T')
  await wait(100)
  assert.equal(third.states.at(-1), 'failed:full')
  assert.equal(host.states.at(-1), 'connected')
  host.room.close()
  await wait(50)
  assert.equal(guest.messages.at(-1), 'bye')
  guest.room.close()
})

test('says when the connection is slow, then gives up only much later', async () => {
  const states = []
  const never = () => ({ publish() {}, check() {}, close() {} })
  openRoom({ role: 'host', token: 'H', code: 'TEST5', beatMs: 20, slowMs: 60, offlineMs: 250, makeBus: never,
    getState: () => ({}), onMessage() {}, onState: (s, why) => states.push(why ? `${s}:${why}` : s) })
  await wait(150)
  assert.deepEqual(states, ['slow'])
  await wait(200)
  assert.deepEqual(states, ['slow', 'failed:offline'])
})

test('silence is noticed and healed', async () => {
  const net = network(0)
  const host = player(net, 'host', 'H')
  const guest = player(net, 'guest', 'G')
  await wait(80)
  guest.bus.deaf = true
  await wait(420)
  assert.equal(host.states.at(-1), 'lost')
  assert.equal(guest.states.at(-1), 'lost')
  guest.bus.deaf = false
  await wait(80)
  assert.equal(host.states.at(-1), 'connected')
  assert.equal(guest.states.at(-1), 'connected')
  host.room.close()
  guest.room.close()
})
