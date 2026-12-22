// The physical board: a three.js scene that fills the page behind the interface.
// It draws only while something moves, so an idle game costs no battery.
import {
  CanvasTexture, Color, CylinderGeometry, DirectionalLight, ExtrudeGeometry, InstancedMesh,
  Matrix4, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, MirroredRepeatWrapping, NeutralToneMapping,
  PCFShadowMap, PMREMGenerator, Path, PerspectiveCamera, Plane, PlaneGeometry, Raycaster, SRGBColorSpace, Scene, Shape,
  Vector2, Vector3, WebGLRenderer,
} from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { CELLS, COLS, ROWS } from './rules.js'

export const DROP_MS = 330 // time from release to first contact

const TILE_TOP = 0.42
const PIECE_H = 0.24
const calm = matchMedia('(prefers-reduced-motion: reduce)')
const cellX = (i) => (i % COLS) - (COLS - 1) / 2
const cellZ = (i) => Math.floor(i / COLS) - (ROWS - 1) / 2

const LOOK = {
  light: { table: '#c0c6c7', key: 2.0, env: 0.42 },
  dark: { table: '#33393e', key: 1.8, env: 0.32 },
}
const WINNER_TABLE = { x: '#ff5a34', o: '#a3d3e6' }

/** Mottled mineral texture: soft noise at several sizes plus fine grain. */
function stoneTexture(size, { low, high, grain, repeat }) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')
  g.fillStyle = `rgb(${high},${high},${high})`
  g.fillRect(0, 0, size, size)
  for (const cells of [4, 9, 22, 60]) {
    const layer = document.createElement('canvas')
    layer.width = layer.height = cells
    const lg = layer.getContext('2d')
    const img = lg.createImageData(cells, cells)
    for (let i = 0; i < img.data.length; i += 4) {
      const v = low + Math.random() * (high - low)
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v
      img.data[i + 3] = 255
    }
    lg.putImageData(img, 0, 0)
    g.globalAlpha = 0.35
    g.imageSmoothingQuality = 'high'
    g.drawImage(layer, 0, 0, size, size)
  }
  g.globalAlpha = 1
  const img = g.getImageData(0, 0, size, size)
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (Math.random() - 0.5) * grain - (Math.random() < 0.004 ? grain * 1.6 : 0)
    img.data[i] += n
    img.data[i + 1] += n
    img.data[i + 2] += n
  }
  g.putImageData(img, 0, 0)
  const t = new CanvasTexture(canvas)
  t.wrapS = t.wrapT = MirroredRepeatWrapping
  t.repeat.set(repeat, repeat)
  t.anisotropy = 8
  return t
}

function pieceGeometry(player) {
  const shape = new Shape()
  if (player === 'x') {
    const w = 0.085 // half the arm width
    const l = 0.37
    const pts = [[w, w], [l, w], [l, -w], [w, -w], [w, -l], [-w, -l], [-w, -w], [-l, -w], [-l, w], [-w, w], [-w, l], [w, l]]
    shape.setFromPoints(pts.map(([x, y]) => new Vector2(x - y, x + y).multiplyScalar(Math.SQRT1_2)))
  } else {
    shape.absarc(0, 0, 0.335, 0, Math.PI * 2)
    const hole = new Path()
    hole.absarc(0, 0, 0.175, 0, Math.PI * 2, true)
    shape.holes.push(hole)
  }
  const bevel = 0.035
  const geo = new ExtrudeGeometry(shape, {
    depth: PIECE_H - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 5, curveSegments: 56,
  })
  geo.rotateX(-Math.PI / 2)
  geo.translate(0, bevel, 0)
  return geo
}

/** Soft dark patch where the board meets the table. */
function contactShadow() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  const g = canvas.getContext('2d')
  g.filter = 'blur(14px)'
  g.fillStyle = '#000'
  g.fillRect(38, 38, 180, 180)
  const mesh = new Mesh(
    new PlaneGeometry((COLS + 0.6) * (256 / 180), (ROWS + 0.6) * (256 / 180)),
    new MeshBasicMaterial({ map: new CanvasTexture(canvas), transparent: true, opacity: 0.5, depthWrite: false }),
  )
  mesh.rotation.x = -Math.PI / 2
  mesh.position.y = 0.004
  return mesh
}

export function createScene({ canvas, stage, onLayout }) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })
  renderer.outputColorSpace = SRGBColorSpace
  renderer.toneMapping = NeutralToneMapping
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = PCFShadowMap

  const scene = new Scene()
  const pmrem = new PMREMGenerator(renderer)
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
  const camera = new PerspectiveCamera(24, 1, 1, 200)

  const key = new DirectionalLight('#fff4e6', 2)
  key.position.set(-5, 10, -4.5)
  key.castShadow = true
  key.shadow.mapSize.set(2048, 2048)
  Object.assign(key.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 1, far: 26 })
  key.shadow.radius = 4
  key.shadow.normalBias = 0.02
  scene.add(key)

  // ---------- table and board ----------
  const tableTex = stoneTexture(1024, { low: 196, high: 255, grain: 22, repeat: 14 })
  const table = new Mesh(new PlaneGeometry(120, 120), new MeshStandardMaterial({ map: tableTex, roughness: 0.85 }))
  table.rotation.x = -Math.PI / 2
  table.receiveShadow = true
  scene.add(table, contactShadow())

  const frame = new Mesh(
    new RoundedBoxGeometry(COLS + 0.5, 0.36, ROWS + 0.5, 6, 0.12),
    new MeshStandardMaterial({ color: '#8d9499', metalness: 1, roughness: 0.36 }),
  )
  frame.position.y = 0.18
  const bed = new Mesh(
    new RoundedBoxGeometry(COLS + 0.12, 0.1, ROWS + 0.12, 3, 0.04),
    new MeshStandardMaterial({ color: '#07090a', roughness: 0.9 }),
  )
  bed.position.y = 0.325
  const slate = stoneTexture(512, { low: 150, high: 255, grain: 40, repeat: 1 })
  const tiles = new InstancedMesh(
    new RoundedBoxGeometry(0.955, 0.16, 0.955, 4, 0.035),
    new MeshStandardMaterial({ map: slate, bumpMap: slate, bumpScale: 0.6, roughness: 0.62 }),
    CELLS,
  )
  const m4 = new Matrix4()
  const tint = new Color()
  const baseTint = Array.from({ length: CELLS }, () => new Color('#3a4349').multiplyScalar(0.92 + Math.random() * 0.16))
  for (let i = 0; i < CELLS; i++) {
    tiles.setMatrixAt(i, m4.makeTranslation(cellX(i), TILE_TOP - 0.08, cellZ(i)))
    tiles.setColorAt(i, baseTint[i])
  }
  for (const mesh of [frame, bed, tiles]) mesh.castShadow = mesh.receiveShadow = true
  scene.add(frame, bed, tiles)

  // ---------- pieces ----------
  const glaze = { roughness: 0.34, clearcoat: 0.7, clearcoatRoughness: 0.18 }
  const kit = {
    x: { geo: pieceGeometry('x'), mat: new MeshPhysicalMaterial({ color: '#ff3d14', ...glaze }) },
    o: { geo: pieceGeometry('o'), mat: new MeshPhysicalMaterial({ color: '#9fd4ea', ...glaze }) },
  }
  const ghosts = {}
  for (const p of ['x', 'o']) {
    const mat = kit[p].mat.clone()
    Object.assign(mat, { transparent: true, opacity: 0.4, depthWrite: false })
    ghosts[p] = new Mesh(kit[p].geo, mat)
    ghosts[p].visible = false
    scene.add(ghosts[p])
  }
  const brass = new MeshStandardMaterial({ color: '#f1c667', metalness: 1, roughness: 0.24 })
  const rodGeo = new CylinderGeometry(0.035, 0.035, 1, 20)
  rodGeo.rotateX(Math.PI / 2)
  rodGeo.translate(0, 0, 0.5) // grows from its first end

  // ---------- animation loop ----------
  const tweens = new Set()
  let frameId = 0
  function draw() { if (!frameId) frameId = requestAnimationFrame(tick) }
  function tween(ms, step, done, delay = 0) {
    if (calm.matches) { step(1); done?.(); draw(); return null }
    const t = { start: performance.now() + delay, ms, step, done }
    tweens.add(t)
    draw()
    return t
  }
  function tick(now) {
    frameId = 0
    for (const t of tweens) {
      const k = Math.min(1, (now - t.start) / t.ms)
      if (k < 0) continue
      t.step(k)
      if (k === 1) { tweens.delete(t); t.done?.() }
    }
    if (swayBy()) place()
    renderer.render(scene, camera)
    if (tweens.size || swaying) draw()
  }

  const placed = new Map() // cell -> { mesh, player }
  function drop(cell, player) {
    const mesh = new Mesh(kit[player].geo, kit[player].mat)
    mesh.castShadow = mesh.receiveShadow = true
    // Nobody sets a piece down perfectly square.
    const yaw = (Math.random() - 0.5) * 0.16
    const x = cellX(cell) + (Math.random() - 0.5) * 0.04
    const z = cellZ(cell) + (Math.random() - 0.5) * 0.04
    const lean = [(Math.random() - 0.5) * 0.7, (Math.random() - 0.5) * 0.7]
    scene.add(mesh)
    placed.set(cell, { mesh, player })
    const total = DROP_MS * 2.1
    mesh.position.set(x, TILE_TOP + 2.4, z)
    tween(total, (k) => {
      const t = (k * total) / DROP_MS // 1 at first contact
      let h
      if (t < 1) h = 2.4 * (1 - t * t)
      else if (t < 1.64) { const b = (t - 1) / 0.32 - 1; h = 0.25 * (1 - b * b) }
      else if (t < 1.94) { const b = (t - 1.64) / 0.15 - 1; h = 0.045 * (1 - b * b) }
      else h = 0
      const wobble = t < 1 ? 1 - t * 0.6 : 0.4 * Math.max(0, 1 - (t - 1) / 0.95) * Math.cos((t - 1) * 13)
      // Raise it by its lowest corner, so a leaning piece never sinks into the tile.
      const lift = (Math.abs(lean[0]) + Math.abs(lean[1])) * Math.abs(wobble) * 0.3
      mesh.position.set(x, TILE_TOP + h + lift, z)
      mesh.rotation.set(lean[0] * wobble, yaw + (1 - Math.min(t, 1)) * 0.8, lean[1] * wobble)
    })
  }
  function lift(cell, delay = 0) {
    const { mesh } = placed.get(cell)
    placed.delete(cell)
    const from = mesh.position.y
    tween(260, (k) => {
      mesh.position.y = from + k * k * 2.2
      mesh.scale.setScalar(1 - k * k)
    }, () => scene.remove(mesh), delay)
  }

  const rods = new Map() // "first-last" -> mesh
  function layRods(lines) {
    const wanted = new Set(lines.map(({ cells }) => `${cells[0]}-${cells.at(-1)}`))
    for (const [id, rod] of rods) if (!wanted.has(id)) { scene.remove(rod); rods.delete(id) }
    for (const { cells } of lines) {
      const id = `${cells[0]}-${cells.at(-1)}`
      if (rods.has(id)) continue
      const a = new Vector3(cellX(cells[0]), 0, cellZ(cells[0]))
      const b = new Vector3(cellX(cells.at(-1)), 0, cellZ(cells.at(-1)))
      const along = b.clone().sub(a)
      const length = along.length() + 0.3
      const rod = new Mesh(rodGeo, brass)
      rod.castShadow = true
      rod.position.copy(a).addScaledVector(along.normalize(), -0.15)
      rod.position.y = TILE_TOP + PIECE_H + 0.035
      rod.rotation.y = Math.atan2(along.x, along.z)
      rod.visible = false
      rods.set(id, rod)
      scene.add(rod)
      const girth = 1 + (cells.length - 3) * 0.35 // longer lines get a heavier rod
      rod.scale.x = rod.scale.y = girth
      tween(380, (k) => {
        rod.visible = true
        rod.scale.z = Math.max(0.001, length * (1 - (1 - k) ** 3))
      }, null, DROP_MS + 120)
    }
  }

  // A brass coin on every rod says what that line is worth.
  const coinGeo = new CylinderGeometry(0.19, 0.19, 0.05, 40)
  const coinMats = new Map()
  function coinMaterials(value) {
    if (!coinMats.has(value)) {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 128
      const g = canvas.getContext('2d')
      g.fillStyle = '#ffd97a'
      g.fillRect(0, 0, 128, 128)
      g.strokeStyle = '#7a5410'
      g.lineWidth = 5
      g.beginPath()
      g.arc(64, 64, 55, 0, Math.PI * 2)
      g.stroke()
      g.fillStyle = '#1a1204'
      g.font = "800 92px 'Saira Variable', sans-serif"
      g.textAlign = 'center'
      const box = g.measureText(value)
      g.fillText(value, 64, 64 + (box.actualBoundingBoxAscent - box.actualBoundingBoxDescent) / 2)
      const map = new CanvasTexture(canvas)
      map.colorSpace = SRGBColorSpace
      map.anisotropy = 8
      const face = new MeshStandardMaterial({ map, roughness: 0.5, metalness: 0.1 })
      coinMats.set(value, [brass, face, face])
    }
    return coinMats.get(value)
  }
  /** A spot on each line, between two pieces, that no other line or coin is using. */
  function coinSpots(lines) {
    const ends = lines.map(({ cells }) => [cellX(cells[0]), cellZ(cells[0]), cellX(cells.at(-1)), cellZ(cells.at(-1))])
    const gap = ([x1, z1, x2, z2], x, z) => {
      const l2 = (x2 - x1) ** 2 + (z2 - z1) ** 2
      const t = Math.min(1, Math.max(0, ((x - x1) * (x2 - x1) + (z - z1) * (z2 - z1)) / l2))
      return Math.hypot(x - x1 - t * (x2 - x1), z - z1 - t * (z2 - z1))
    }
    const taken = []
    return lines.map(({ cells }, i) => {
      const [x1, z1, x2, z2] = ends[i]
      const steps = cells.length - 1
      let best = null
      for (let s = 0.25; s < steps; s += 0.25) {
        const x = x1 + ((x2 - x1) * s) / steps
        const z = z1 + ((z2 - z1) * s) / steps
        let cost = Math.abs(s - steps / 2) * 0.1 + Math.abs((s % 1) - 0.5) * 0.8
        ends.forEach((e, n) => { if (n !== i) cost += Math.max(0, 0.26 - gap(e, x, z)) * 12 })
        for (const [tx, tz] of taken) cost += Math.max(0, 0.42 - Math.hypot(x - tx, z - tz)) * 40
        if (!best || cost < best.cost) best = { x, z, cost }
      }
      taken.push([best.x, best.z])
      return best
    })
  }
  const coins = new Map() // "first-last" -> mesh
  function layCoins(lines) {
    const ids = lines.map(({ cells }) => `${cells[0]}-${cells.at(-1)}`)
    for (const [id, coin] of coins) if (!ids.includes(id)) { scene.remove(coin); coins.delete(id) }
    coinSpots(lines).forEach(({ x, z }, i) => {
      let coin = coins.get(ids[i])
      if (!coin) {
        coin = new Mesh(coinGeo, coinMaterials(lines[i].points))
        coin.rotation.y = Math.PI / 2 // turns the number to face the players
        coin.castShadow = true
        coin.scale.setScalar(0.001)
        coins.set(ids[i], coin)
        scene.add(coin)
        const mesh = coin
        tween(260, (k) => mesh.scale.setScalar(Math.max(0.001, 1 + 2.2 * (k - 1) ** 3 + 1.2 * (k - 1) ** 2)), null, DROP_MS + 420)
      }
      coin.position.set(x, TILE_TOP + PIECE_H + 0.1, z)
    })
  }

  // ---------- camera ----------
  let sway = { x: 0, y: 0 }
  const aim = { x: 0, y: 0 }
  let swaying = false
  let distance = 20
  function swayBy() {
    if (!swaying) return false
    sway.x += (aim.x - sway.x) * 0.08
    sway.y += (aim.y - sway.y) * 0.08
    if (Math.abs(aim.x - sway.x) + Math.abs(aim.y - sway.y) < 0.002) swaying = false
    return true
  }
  function place() {
    const tilt = 0.44 + sway.y * 0.035
    const turn = sway.x * 0.05
    camera.position.set(
      Math.sin(tilt) * Math.sin(turn) * distance, Math.cos(tilt) * distance, Math.sin(tilt) * Math.cos(turn) * distance)
    camera.lookAt(0, 0.2, 0)
    camera.updateMatrixWorld()
  }
  const v = new Vector3()
  const toScreen = (x, y, z) => {
    v.set(x, y, z).project(camera)
    return [((v.x + 1) / 2) * innerWidth, ((1 - v.y) / 2) * innerHeight]
  }
  function boardBox() {
    const xs = []
    const ys = []
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (const y of [0, TILE_TOP + PIECE_H]) {
      const [x, yy] = toScreen(sx * (COLS / 2 + 0.25), y, sz * (ROWS / 2 + 0.25))
      xs.push(x)
      ys.push(yy)
    }
    return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) }
  }

  /** Zoom and shift the view so the board sits exactly in the space the page leaves for it. */
  function layout() {
    const w = innerWidth
    const h = innerHeight
    const box = stage.getBoundingClientRect()
    if (!box.width || !box.height) return
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.clearViewOffset()
    camera.updateProjectionMatrix()
    sway = { x: 0, y: 0 }
    let near = 4
    let far = 120
    for (let i = 0; i < 24; i++) {
      distance = (near + far) / 2
      place()
      const b = boardBox()
      if (b.right - b.left > box.width || b.bottom - b.top > box.height) near = distance
      else far = distance
    }
    distance = far
    place()
    const b = boardBox()
    const dx = box.left + box.width / 2 - (b.left + b.right) / 2
    const dy = box.top + box.height / 2 - (b.top + b.bottom) / 2
    camera.setViewOffset(w, h, -dx, -dy, w, h)
    onLayout(Array.from({ length: CELLS }, (_, i) => {
      const [x1, y1] = toScreen(cellX(i) - 0.5, TILE_TOP, cellZ(i) - 0.5)
      const [x2, y2] = toScreen(cellX(i) + 0.5, TILE_TOP, cellZ(i) + 0.5)
      return { x: x1 - box.left, y: y1 - box.top, w: x2 - x1, h: y2 - y1 }
    }))
    draw()
  }

  // ---------- picking and highlight ----------
  const ray = new Raycaster()
  const top = new Plane(new Vector3(0, 1, 0), -TILE_TOP)
  function pick(clientX, clientY) {
    ray.setFromCamera(new Vector2((clientX / innerWidth) * 2 - 1, 1 - (clientY / innerHeight) * 2), camera)
    if (!ray.ray.intersectPlane(top, v)) return -1
    const c = Math.floor(v.x + COLS / 2)
    const r = Math.floor(v.z + ROWS / 2)
    return c >= 0 && c < COLS && r >= 0 && r < ROWS ? r * COLS + c : -1
  }
  let lit = -1
  /** Lights a tile and, when given a player, shows where their piece would go. */
  function highlight(cell, player) {
    ghosts.x.visible = ghosts.o.visible = false
    if (lit >= 0) tiles.setColorAt(lit, baseTint[lit])
    lit = cell
    if (cell >= 0) {
      tiles.setColorAt(cell, tint.copy(baseTint[cell]).multiplyScalar(player ? 2.1 : 1.6))
      if (player) {
        ghosts[player].visible = true
        ghosts[player].position.set(cellX(cell), TILE_TOP + 0.12, cellZ(cell))
      }
    }
    tiles.instanceColor.needsUpdate = true
    draw()
  }

  // ---------- state from the game ----------
  let paint = ''
  function setMood(theme, winner) {
    if (paint === theme + winner) return
    const first = !paint
    paint = theme + winner
    const look = LOOK[theme]
    const from = table.material.color.clone()
    const to = new Color(WINNER_TABLE[winner] || look.table)
    const [k0, e0] = [key.intensity, scene.environmentIntensity]
    const step = (k) => {
      const s = k * k * (3 - 2 * k)
      table.material.color.lerpColors(from, to, s)
      // A winner's colour needs the light up, even in dark mode.
      key.intensity = k0 + ((winner && winner !== 'draw' ? LOOK.light.key : look.key) - k0) * s
      scene.environmentIntensity = e0 + ((winner && winner !== 'draw' ? LOOK.light.env : look.env) - e0) * s
    }
    if (first) { step(1); draw() } else tween(700, step, null, winner ? DROP_MS + 250 : 0)
  }

  function sync({ history, lines, theme, winner }) {
    const want = new Map(history.map((h) => [h.cell, h.player]))
    let n = 0
    for (const cell of [...placed.keys()]) {
      if (want.get(cell) !== placed.get(cell).player) lift(cell, history.length ? 0 : n++ * 12)
    }
    for (const [cell, player] of want) if (!placed.has(cell)) drop(cell, player)
    layRods(lines)
    layCoins(lines)
    setMood(theme, winner)
    draw()
  }

  new ResizeObserver(layout).observe(stage)
  addEventListener('resize', layout)
  addEventListener('scroll', layout, { passive: true })
  if (matchMedia('(hover: hover)').matches) {
    addEventListener('pointermove', (e) => {
      if (calm.matches) return
      aim.x = (e.clientX / innerWidth) * 2 - 1
      aim.y = (e.clientY / innerHeight) * 2 - 1
      swaying = true
      draw()
    }, { passive: true })
  }
  layout()
  return { sync, highlight, pick }
}
