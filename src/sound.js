// All effects are synthesised, so there are no audio files to load.
let ctx
let noise
let on = true

export const setSound = (value) => { on = value }

function ready() {
  if (!on) return false
  try {
    ctx ??= new AudioContext()
    if (ctx.state === 'suspended') ctx.resume()
    if (!noise) {
      noise = ctx.createBuffer(1, ctx.sampleRate * 0.1, ctx.sampleRate)
      const d = noise.getChannelData(0)
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
    }
    return true
  } catch { return false }
}

function ring({ freq, at = 0, length = 0.12, gain = 0.16, type = 'sine' }) {
  const t = ctx.currentTime + at
  const osc = ctx.createOscillator()
  const amp = ctx.createGain()
  osc.type = type
  osc.frequency.value = freq
  amp.gain.setValueAtTime(0.0001, t)
  amp.gain.exponentialRampToValueAtTime(gain, t + 0.003)
  amp.gain.exponentialRampToValueAtTime(0.0001, t + length)
  osc.connect(amp).connect(ctx.destination)
  osc.start(t)
  osc.stop(t + length + 0.02)
}

function knock(at, force, pitch) {
  const t = ctx.currentTime + at
  const src = ctx.createBufferSource()
  const band = ctx.createBiquadFilter()
  const amp = ctx.createGain()
  src.buffer = noise
  band.type = 'bandpass'
  band.frequency.value = 2300 * pitch
  band.Q.value = 0.8
  amp.gain.setValueAtTime(0.5 * force, t)
  amp.gain.exponentialRampToValueAtTime(0.0001, t + 0.035)
  src.connect(band).connect(amp).connect(ctx.destination)
  src.start(t)
  // Overtones of a small hard object, over the thud of the board underneath.
  ring({ freq: 1180 * pitch, at, length: 0.07, gain: 0.09 * force })
  ring({ freq: 2790 * pitch, at, length: 0.045, gain: 0.05 * force })
  ring({ freq: 150, at, length: 0.09, gain: 0.3 * force })
}

/** A piece landing: contact, then the two small bounces the scene shows. */
export function playLand(player, delayMs) {
  if (!ready()) return
  const pitch = (player === 'x' ? 0.9 : 1.12) * (0.94 + Math.random() * 0.12)
  const d = delayMs / 1000
  knock(d, 1, pitch)
  if (!d) return
  knock(d * 1.64, 0.35, pitch * 1.03)
  knock(d * 1.94, 0.12, pitch * 1.05)
}

/** Struck metal, one note per point. */
export function playPoints(count, delayMs) {
  if (!ready()) return
  for (let i = 0; i < Math.min(count, 5); i++) {
    const at = delayMs / 1000 + 0.12 + i * 0.1
    const freq = 784 * 2 ** ([0, 4, 7, 12, 16][i] / 12)
    ring({ freq, at, length: 0.7, gain: 0.1 })
    ring({ freq: freq * 2.76, at, length: 0.3, gain: 0.03 })
  }
}

export function playEnd(won, delayMs) {
  if (!ready()) return
  const notes = won ? [0, 7, 12, 16, 19] : [7, 3, 0]
  notes.forEach((n, i) => {
    const freq = 392 * 2 ** (n / 12)
    ring({ freq, at: delayMs / 1000 + 0.45 + i * 0.11, length: 0.9, gain: 0.1 })
  })
}
