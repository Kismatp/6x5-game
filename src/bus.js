// A shared message channel over free public MQTT servers. Both players connect
// outwards to them, so home routers and mobile networks do not get in the way.
// Every message goes through all servers at once; any single one is enough.

const SERVERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081/mqtt',
]
// We hear our own messages back, so long silence means a dead socket. Weak
// connections can stall for ten seconds and recover, so do not give up sooner.
const SILENT_MS = 20000

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const text = (s) => { const b = encoder.encode(s); return [b.length >> 8, b.length & 255, ...b] }

/** One MQTT 3.1.1 packet: type byte, variable-length size, body. */
export function packet(type, body) {
  const size = []
  let n = body.length
  do { size.push((n % 128) | (n > 127 ? 128 : 0)); n = Math.floor(n / 128) } while (n)
  return new Uint8Array([type, ...size, ...body])
}
export const publishPacket = (topic, message) => packet(0x30, [...text(topic), ...encoder.encode(message)])

/** Splits received bytes into packets; returns them with any unfinished remainder. */
export function readPackets(bytes) {
  const packets = []
  let at = 0
  while (at + 2 <= bytes.length) {
    let size = 0
    let scale = 1
    let i = at + 1
    let more = true
    while (more && i < bytes.length && i < at + 5) {
      size += (bytes[i] & 127) * scale
      scale *= 128
      more = (bytes[i++] & 128) !== 0
    }
    if (more || i + size > bytes.length) break
    packets.push({ type: bytes[at] >> 4, flags: bytes[at] & 15, body: bytes.subarray(i, i + size) })
    at = i + size
  }
  return { packets, rest: bytes.slice(at) }
}
export function readPublish({ flags, body }) {
  const start = 2 + ((body[0] << 8) | body[1]) + (flags & 6 ? 2 : 0)
  return decoder.decode(body.subarray(start))
}

export function openBus(topic, { onText, onUp }) {
  let closed = false
  const links = SERVERS.map((url) => ({ url, ws: null, up: false, lastIn: 0, wait: 1000, timer: 0 }))

  function connect(link) {
    clearTimeout(link.timer)
    if (closed) return
    const old = link.ws
    link.up = false
    link.lastIn = Date.now()
    let ws
    try { ws = new WebSocket(link.url, 'mqtt') } catch { return retry(link) }
    link.ws = ws
    old?.close()
    ws.binaryType = 'arraybuffer'
    let rest = new Uint8Array()
    ws.onopen = () => {
      const id = `ff${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 10)}`
      ws.send(packet(0x10, [...text('MQTT'), 4, 2, 0, 60, ...text(id)]))
    }
    ws.onmessage = ({ data }) => {
      if (link.ws !== ws || closed) return
      link.lastIn = Date.now()
      const chunk = new Uint8Array(data)
      const all = new Uint8Array(rest.length + chunk.length)
      all.set(rest)
      all.set(chunk, rest.length)
      const read = readPackets(all)
      rest = read.rest
      for (const p of read.packets) {
        if (p.type === 2) { // connection accepted, or not
          if (p.body[1] === 0) ws.send(packet(0x82, [0, 1, ...text(topic), 0]))
          else ws.close()
        } else if (p.type === 9) { // subscribed
          link.up = true
          link.wait = 1000
          onUp()
        } else if (p.type === 3) onText(readPublish(p))
      }
    }
    ws.onclose = () => { if (link.ws === ws) retry(link) }
  }
  function retry(link) {
    link.up = false
    link.ws = null
    if (closed) return
    clearTimeout(link.timer)
    link.timer = setTimeout(() => connect(link), link.wait)
    link.wait = Math.min(link.wait * 1.7, 10000)
  }

  links.forEach(connect)
  return {
    publish(message) {
      const bytes = publishPacket(topic, message)
      for (const l of links) if (l.up && l.ws?.readyState === 1) l.ws.send(bytes)
    },
    /** Replaces dead sockets. With hurry, also stops waiting between retries. */
    check(hurry = false) {
      for (const l of links) {
        if (l.ws ? Date.now() - l.lastIn > (hurry && l.up ? 6000 : SILENT_MS) : hurry) connect(l)
      }
    },
    close() {
      closed = true
      for (const l of links) { clearTimeout(l.timer); l.ws?.close() }
    },
  }
}
