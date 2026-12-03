// Loom client — the hero sphere component.

const HERO_VERTEX = `
attribute vec3 aPos;
attribute float aRand;
attribute float aKind;
attribute vec3 aColour;
attribute float aSel;
uniform mat3 uRot;
uniform float uTime;
uniform float uSize;
uniform float uZoom;
uniform float uAspect;
uniform float uFit;
uniform float uBreath;
uniform float uFade;
uniform float uPulse;
uniform float uChaos;
uniform float uWave;
varying float vGlow;
varying float vPulse;
varying float vKind;
varying vec3 vColour;
varying float vSel;
void main() {
  // A travelling ripple, not a uniform scale: two sine bands on different axes,
  // so opposite points of the shell are out of phase. This is the same formula
  // as heroWave() in 20-gl.js, which the Canvas2D path calls — keep them equal.
  float primary = sin(2.6 * (aPos.x * 0.9 + aPos.y * 0.4 + aPos.z * 0.2) - 0.62 * uTime * 6.2831853);
  float secondary = sin(3.64 * (aPos.y * 0.8 - aPos.z * 0.6) + 0.41 * uTime * 6.2831853 + 1.7);
  float travel = (primary * 0.055 + secondary * 0.022) * uWave;
  vec3 p = uRot * aPos * (uBreath * (1.0 + travel));
  float depth = 1.0 + p.z * 0.35;
  gl_Position = vec4(vec2(p.x / depth / uAspect, p.y / depth) * uZoom * uFit, 0.0, 1.0);
  float twinkle = 0.7 + 0.3 * sin(uTime * (0.9 + aRand * 2.2) + aRand * 31.4);
  // Chaos is the indexing state: every dot gets its own fast, uneven flicker,
  // so the shell stutters instead of breathing.
  float flicker = 1.0 + uChaos * (0.5 * sin(uTime * (6.0 + aRand * 17.0) + aRand * 97.0) + (aRand - 0.5) * 0.9);
  // The crest of the ripple reads slightly larger, so the wave is legible even
  // where its radial travel is edge-on to the camera.
  float crest = 1.0 + primary * 0.22 * uWave;
  gl_PointSize = uSize * (0.62 + aRand * 1.25) * twinkle * (0.94 + 0.18 * uPulse) * crest * max(0.25, flicker) / depth * mix(1.0, 3.4, aSel);
  vGlow = twinkle * (0.72 + 0.46 * uPulse);
  vPulse = uPulse;
  vKind = aKind;
  vColour = aColour;
  vSel = aSel;
}
`

const HERO_FRAGMENT = `
precision mediump float;
uniform float uFade;
varying float vGlow;
varying float vPulse;
varying float vKind;
varying vec3 vColour;
varying float vSel;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d);
  if (r > 0.5) discard;
  float core = smoothstep(0.5, 0.0, r);
  // The point wears its node kind. Degree is magnitude, not category, so it
  // lifts brightness only and never moves the hue.
  vec3 ink = vColour * (0.86 + vKind * 0.22);
  // The selected node turns white-hot and keeps a solid core, so "bold" reads
  // even where the shell is dense.
  ink = mix(ink, vec3(1.0, 0.98, 1.0), vSel * 0.9);
  float alpha = core * (0.62 + vGlow * 0.38);
  alpha = mix(alpha, min(1.0, alpha + 0.4), vSel) * uFade;
  gl_FragColor = vec4(ink * (0.9 + vPulse * 0.14 + core * 0.22 + vSel * 0.5), alpha);
}
`

const LINE_VERTEX = `
attribute vec3 aPos;
uniform mat3 uRot;
uniform float uZoom;
uniform float uAspect;
uniform float uFit;
uniform float uTime;
uniform float uWave;
void main() {
  // The lattice rides the same ripple as the points, or the edges would detach
  // from the shell they connect.
  float primary = sin(2.6 * (aPos.x * 0.9 + aPos.y * 0.4 + aPos.z * 0.2) - 0.62 * uTime * 6.2831853);
  float secondary = sin(3.64 * (aPos.y * 0.8 - aPos.z * 0.6) + 0.41 * uTime * 6.2831853 + 1.7);
  float travel = (primary * 0.055 + secondary * 0.022) * uWave;
  vec3 p = uRot * aPos * (1.0 + travel);
  gl_Position = vec4(vec2(p.x / uAspect, p.y) / (1.0 + p.z * 0.35) * uZoom * uFit, 0.0, 1.0);
}
`

const LINE_FRAGMENT = `
precision mediump float;
uniform vec4 uColor;
void main() { gl_FragColor = uColor; }
`

const GLOW_VERTEX = `
attribute vec2 aCorner;
varying vec2 vUv;
void main() { vUv = aCorner; gl_Position = vec4(aCorner, 0.0, 1.0); }
`

const GLOW_FRAGMENT = `
precision mediump float;
varying vec2 vUv;
uniform vec3 uColor;
uniform float uPulse;
uniform float uCore;
uniform float uAspect;
void main() {
  float d = length(vUv * vec2(uAspect, 1.0));
  float halo = smoothstep(0.88, 0.0, d);
  float coreRadius = 0.17 * uCore;
  float core = smoothstep(coreRadius, 0.0, d);
  float alpha = halo * halo * halo * (0.10 + uPulse * 0.08) + core * (0.30 + uPulse * 0.16);
  // The core is a light source, not a brand moment: it stays near-white and
  // only picks up the accent at its rim.
  vec3 ink = mix(vec3(0.93, 0.94, 0.97), uColor, smoothstep(0.0, coreRadius, d));
  gl_FragColor = vec4(ink * (0.62 + uPulse * 0.55), alpha * (0.6 + uPulse * 0.55));
}
`

const LEAD_VERTEX = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`

function compileShader(gl, type, source) {
  const shader = gl.createShader(type)
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS) !== true) {
    const log = gl.getShaderInfoLog(shader)
    const status = gl.getShaderParameter(shader, gl.COMPILE_STATUS)
    gl.deleteShader(shader)
    throw new Error(`shader failed: ${log} status=${String(status)} error=${gl.getError()} length=${source.length}`)
  }
  return shader
}

function linkProgram(gl, vertexSource, fragmentSource) {
  const program = gl.createProgram()
  gl.attachShader(program, compileShader(gl, gl.VERTEX_SHADER, vertexSource))
  gl.attachShader(program, compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource))
  gl.linkProgram(program)
  if (gl.getProgramParameter(program, gl.LINK_STATUS) !== true) {
    throw new Error(`program failed: ${gl.getProgramInfoLog(program)}`)
  }
  return program
}

const CHIP_ANCHORS = [
  { x: 15, y: 24 },
  { x: 86, y: 20 },
  { x: 84, y: 58 },
  { x: 14, y: 60 },
]
// One accent for every chip: the chips name hubs, they are not categories, so
// four different hues would encode nothing and cost the palette its calm.
const CHIP_ACCENT = ACCENTS.accent

// The legend names every kind the sphere can paint, in the same order the
// palette defines them, so a swatch is never the only thing carrying a kind.
const LEGEND_KINDS = [
  ['Function', KINDS.Function],
  ['Interface', KINDS.Interface],
  ['Module', KINDS.Module],
  ['Class', KINDS.Class],
  ['Route', KINDS.Route],
  ['File', KINDS.File],
  ['other', KINDS.Variable],
]

/** CSS colour for one point of the hero payload, from its kind triple. */
function kindCss(data, index) {
  const r = Math.round((data.kindColours[index * 3] || 0) * 255)
  const g = Math.round((data.kindColours[index * 3 + 1] || 0) * 255)
  const b = Math.round((data.kindColours[index * 3 + 2] || 0) * 255)
  return 'rgb(' + r + ',' + g + ',' + b + ')'
}

/**
 * The sphere. One WebGL2 pass draws a glow core, a sparse edge lattice and the
 * pulsing shell; the same geometry is drawn on a 2D context when WebGL2 is not
 * available, so the hero degrades instead of disappearing.
 */
function HeroSphere({ nodes, edges, selected, onSelect, spin, resetToken, indexing }) {
  const wrapRef = React.useRef(null)
  const canvasRef = React.useRef(null)
  const glRef = React.useRef(null)
  const [size, setSize] = React.useState({ width: 0, height: 0 })
  const [renderer, setRenderer] = React.useState('pending')
  const data = React.useMemo(() => heroData(nodes || [], edges || []), [nodes, edges])
  const viewRef = React.useRef({ yaw: 0.6, pitch: 0.22, zoom: 1, dragging: false, lx: 0, ly: 0, userMoved: false, animate: true, clock: 0 })
  const dataRef = React.useRef(data)
  dataRef.current = data
  // Spin and "reset view" are written straight onto the live view object the
  // render loop owns, so toggling them never restarts the renderer.
  React.useLayoutEffect(() => {
    // `animate` is what the loop reads; an explicit "spin on" wins over the OS
    // reduced-motion hint, which only decides the default (see Shell).
    viewRef.current.animate = spin !== false
    viewRef.current.spin = spin !== false
  }, [spin])
  React.useEffect(() => {
    const view = viewRef.current
    view.yaw = 0.6
    view.pitch = 0.22
    view.zoom = 1
    view.dragging = false
    view.userMoved = false
  }, [resetToken])
  const selectedRef = React.useRef(selected)
  selectedRef.current = selected
  // The render loop reads this, so an indexing run starts collapsing without
  // tearing down and rebuilding the GL context.
  const indexingRef = React.useRef(indexing === true)
  indexingRef.current = indexing === true
  const onSelectRef = React.useRef(onSelect)
  onSelectRef.current = onSelect

  /**
   * Size the backing store to the real box.
   *
   * The panel can mount before its grid row has a size, and the DSH shell can
   * mount a plugin page inside a hidden container — in both cases the first
   * measure is 0x0 and the hero used to keep a 640x400 store until the user
   * resized the window. So: retry on animation frames until the box is real,
   * and re-measure on window resize, on ResizeObserver and on visibility.
   */
  React.useEffect(() => {
    const element = wrapRef.current
    if (!element || typeof element.getBoundingClientRect !== 'function') return undefined
    let tries = 0
    let raf = 0
    const measure = () => {
      const rect = element.getBoundingClientRect()
      const width = Math.round(rect.width)
      const height = Math.round(rect.height)
      if (width < 8 || height < 8) {
        // No box yet. Draw at a usable default rather than leaving the sphere
        // pending, and keep asking for the real box for a couple of seconds:
        // the shell can mount the page inside a hidden container.
        setSize((previous) => (previous.width === 0 ? { width: 640, height: 400 } : previous))
        if (tries < 120 && typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
          tries += 1
          raf = window.requestAnimationFrame(measure)
        }
        return
      }
      tries = 0
      setSize((previous) => (previous.width === width && previous.height === height ? previous : { width, height }))
    }
    measure()
    let observer = null
    if (typeof window !== 'undefined' && typeof window.ResizeObserver === 'function') {
      observer = new window.ResizeObserver(measure)
      observer.observe(element)
    }
    const onResize = () => measure()
    const onVisible = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') measure()
    }
    if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('resize', onResize)
    if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('visibilitychange', onVisible)
    return () => {
      if (raf !== 0) window.cancelAnimationFrame(raf)
      if (observer !== null) observer.disconnect()
      if (typeof window !== 'undefined' && window.removeEventListener) window.removeEventListener('resize', onResize)
      if (typeof document !== 'undefined' && document.removeEventListener) document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  React.useEffect(
    () => () => {
      const gl = glRef.current
      glRef.current = null
      if (gl === null || typeof gl.getExtension !== 'function') return
      const lose = gl.getExtension('WEBGL_lose_context')
      if (lose && typeof lose.loseContext === 'function') lose.loseContext()
    },
    [],
  )

  React.useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || typeof canvas.getContext !== 'function') {
      setRenderer('text')
      return undefined
    }
    // No box yet: drawing into a 1x1 store is what made the sphere look like it
    // only appeared after a resize. Wait for the measurement instead.
    if (size.width < 8 || size.height < 8) return undefined
    // A canvas keeps one context for its lifetime: creating it once here means a
    // resize re-renders into the same GL context instead of losing it, and the
    // context is only released when the component unmounts.
    let gl = glRef.current
    if (gl === null) {
      try {
        gl = canvas.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: false })
      } catch {
        gl = null
      }
      glRef.current = gl
    }
    const reduced = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false
    const dpr = Math.min(2, Math.max(1, (typeof window !== 'undefined' && window.devicePixelRatio) || 1))
    canvas.width = Math.max(1, Math.round(size.width * dpr))
    canvas.height = Math.max(1, Math.round(size.height * dpr))

    if (gl !== null && typeof gl.createShader === 'function') {
      try {
        setRenderer('webgl2')
        return runWebgl(gl, canvas, size, canvasRef, viewRef, dataRef, selectedRef, indexingRef, reduced, dpr)
      } catch (error) {
        console.error('[dsh-loom] webgl2 hero failed, falling back to 2D', error)
      }
    }
    const context2d = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null
    if (context2d === null || context2d === undefined) {
      setRenderer('text')
      return undefined
    }
    setRenderer('canvas2d')
    return runCanvas2d(context2d, canvas, size, canvasRef, viewRef, dataRef, selectedRef, indexingRef, reduced, dpr)
  }, [size.width, size.height])

  const anchors = data.hubs.map((hub, index) => ({ hub, ...CHIP_ANCHORS[index % CHIP_ANCHORS.length], accent: CHIP_ACCENT }))
  const selectedNode = (nodes || []).find((node) => node.id === selected) || null
  return h(
    'div',
    { className: 'loom-stage', ref: wrapRef },
    h('canvas', {
      ref: canvasRef,
      tabIndex: 0,
      role: 'img',
      'aria-label': `Graph sphere: ${data.count} nodes, ${data.hubs.length} hubs. Drag to orbit, scroll to zoom.`,
      'data-renderer': renderer,
      onPointerDown: (event) => {
        const view = viewRef.current
        view.dragging = true
        view.userMoved = true
        view.lx = event.clientX
        view.ly = event.clientY
        if (event.currentTarget && event.currentTarget.setPointerCapture) event.currentTarget.setPointerCapture(event.pointerId)
      },
      onPointerMove: (event) => {
        const view = viewRef.current
        if (!view.dragging) return
        view.yaw += (event.clientX - view.lx) * 0.008
        view.pitch = Math.max(-1.2, Math.min(1.2, view.pitch + (event.clientY - view.ly) * 0.006))
        view.lx = event.clientX
        view.ly = event.clientY
      },
      onPointerUp: () => {
        viewRef.current.dragging = false
      },
      onPointerLeave: () => {
        viewRef.current.dragging = false
      },
      onWheel: (event) => {
        event.preventDefault()
        const view = viewRef.current
        view.zoom = Math.max(0.62, Math.min(1.7, view.zoom * Math.exp(-event.deltaY * 0.0012)))
        view.userMoved = true
      },
      onClick: (event) => {
        const rect = event.currentTarget.getBoundingClientRect()
        const x = (event.clientX - rect.left) / Math.max(1, rect.width)
        const y = (event.clientY - rect.top) / Math.max(1, rect.height)
        const view = viewRef.current
        const matrix = rotationMatrix(view.yaw, view.pitch)
        const aspect = Math.max(0.3, rect.width / Math.max(1, rect.height))
        let best = null
        let bestDistance = 0.045
        for (let index = 0; index < dataRef.current.count; index += 1) {
          const point = projectHero(
            [dataRef.current.positions[index * 3], dataRef.current.positions[index * 3 + 1], dataRef.current.positions[index * 3 + 2]],
            matrix,
            view.zoom,
            aspect,
          )
          const dx = (point.x * 0.5 + 0.5) - x
          const dy = (0.5 - point.y * 0.5) - y
          const distance = Math.hypot(dx, dy)
          if (distance < bestDistance) {
            best = dataRef.current.ids[index]
            bestDistance = distance
          }
        }
        if (best !== null && onSelectRef.current) onSelectRef.current(best)
      },
    }),
    data.hubs.length > 0
      ? anchors.map((anchor) =>
          h(
            'button',
            {
              key: anchor.hub.id,
              type: 'button',
              className: cx('loom-chip', selectedNode !== null && selectedNode.id === anchor.hub.id && 'is-selected'),
              style: { left: `${anchor.x}%`, top: `${anchor.y}%`, '--accent': anchor.accent },
              title: `${anchor.hub.name} · ${anchor.hub.degree} edges — click to inspect`,
              onClick: () => onSelectRef.current && onSelectRef.current(anchor.hub.id),
            },
            h('i', null),
            h('span', null, anchor.hub.name),
            h('em', { style: { color: 'var(--ink-4)', fontStyle: 'normal' } }, String(anchor.hub.degree)),
          ),
        )
      : null,
    h(
      'div',
      { className: 'loom-hero-hud' },
      h(
        'div',
        { className: 'loom-hero-title' },
        h('b', null, 'Memory sphere'),
        h('span', null, `${count(data.count)} nodes · ${count((edges || []).length)} edges · ${renderer}`),
        h(
          'span',
          { className: cx('loom-hero-state', spin !== false && 'is-on') },
          spin !== false
            ? prefersReducedMotion()
              ? 'rotating · gentle (system reduced motion)'
              : 'rotating'
            : 'paused',
        ),
        indexing === true ? h('span', { className: 'loom-hero-state is-hot' }, 'indexing · collapsing') : null,
        selectedNode !== null
          ? h('span', { className: 'loom-hero-selected' }, 'selected · ', h('b', null, selectedNode.name), ` · ${selectedNode.label}`)
          : h('span', { className: 'loom-hero-hint' }, 'click any dot to inspect it'),
      ),
      h(
        'div',
        { className: 'loom-hero-legend' },
        LEGEND_KINDS.map(([label, colour]) =>
          h('span', { key: label, style: { color: colour } }, h('i', null), label),
        ),
        h('span', { className: 'loom-hero-hint is-end' }, 'drag to orbit · scroll to zoom'),
      ),
    ),
  )
}

function runWebgl(gl, canvas, size, canvasRef, viewRef, dataRef, selectedRef, indexingRef, reduced, dpr) {
  const pointProgram = linkProgram(gl, HERO_VERTEX, HERO_FRAGMENT)
  const lineProgram = linkProgram(gl, LINE_VERTEX, LINE_FRAGMENT)
  const glowProgram = linkProgram(gl, GLOW_VERTEX, GLOW_FRAGMENT)
  const leadProgram = linkProgram(gl, LEAD_VERTEX, LINE_FRAGMENT)

  const pointBuffers = { pos: gl.createBuffer(), rand: gl.createBuffer(), kind: gl.createBuffer(), colour: gl.createBuffer(), sel: gl.createBuffer() }
  const dustBuffers = { pos: gl.createBuffer(), rand: gl.createBuffer(), kind: gl.createBuffer(), colour: gl.createBuffer() }
  const edgeBuffer = gl.createBuffer()
  const leaderBuffer = gl.createBuffer()
  const cornerBuffer = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, cornerBuffer)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, -1, 1, 1, -1, 1]), gl.STATIC_DRAW)

  // Two orbit rings, the way the reference frames the core: thin, additive and
  // slightly wider than the shell so they read as a camera, not a boundary.
  const RING_SEGMENTS = 128
  const rings = []
  for (const [tilt, spin] of [[0.32, 0.4], [-0.55, 1.35]]) {
    const circle = new Float32Array(RING_SEGMENTS * 3)
    for (let index = 0; index < RING_SEGMENTS; index += 1) {
      const angle = (index / RING_SEGMENTS) * Math.PI * 2
      const x = Math.cos(angle * 1.0) * 1.16
      const y = Math.sin(angle * 1.0) * 1.16
      const cy = Math.cos(tilt)
      const sy = Math.sin(tilt)
      const cspin = Math.cos(spin)
      const sspin = Math.sin(spin)
      circle[index * 3] = x * cspin - y * sy * sspin
      circle[index * 3 + 1] = x * sspin + y * cy
      circle[index * 3 + 2] = y * sy * cspin
    }
    rings.push(circle)
  }
  const ringBuffers = rings.map((circle) => {
    const buffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, circle, gl.STATIC_DRAW)
    return buffer
  })

  const upload = () => {
    const data = dataRef.current
    gl.bindBuffer(gl.ARRAY_BUFFER, pointBuffers.pos)
    gl.bufferData(gl.ARRAY_BUFFER, data.positions, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, pointBuffers.rand)
    gl.bufferData(gl.ARRAY_BUFFER, data.random, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, pointBuffers.kind)
    gl.bufferData(gl.ARRAY_BUFFER, data.kinds, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, pointBuffers.colour)
    gl.bufferData(gl.ARRAY_BUFFER, data.kindColours, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, pointBuffers.sel)
    gl.bufferData(gl.ARRAY_BUFFER, heroSelectionMask(data, selectedRef.current), gl.DYNAMIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, dustBuffers.pos)
    gl.bufferData(gl.ARRAY_BUFFER, data.dustPositions, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, dustBuffers.rand)
    gl.bufferData(gl.ARRAY_BUFFER, data.dustRandom, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, dustBuffers.kind)
    gl.bufferData(gl.ARRAY_BUFFER, data.dustKinds, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, dustBuffers.colour)
    gl.bufferData(gl.ARRAY_BUFFER, data.dustColours, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, edgeBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, data.edgePositions, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, leaderBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(8), gl.DYNAMIC_DRAW)
  }
  upload()

  // The panel mounts the hero before the graph has arrived: boot() is two round
  // trips, so the first render sees an empty node list. `upload()` used to run
  // only here, which left the position buffer holding zero points while the loop
  // asked for data.count of them — the sphere stayed blank until a resize
  // re-ran the effect and uploaded again. Refill whenever the payload changes.
  let uploaded = dataRef.current

  const locate = (program, names) => {
    const result = {}
    for (const name of names) result[name] = gl.getUniformLocation(program, name)
    return result
  }
  const pointUniforms = locate(pointProgram, ['uRot', 'uTime', 'uSize', 'uZoom', 'uAspect', 'uFit', 'uBreath', 'uFade', 'uPulse', 'uChaos', 'uWave'])
  const lineUniforms = locate(lineProgram, ['uRot', 'uZoom', 'uColor', 'uAspect', 'uFit', 'uTime', 'uWave'])
  const glowUniforms = locate(glowProgram, ['uColor', 'uPulse', 'uCore', 'uAspect'])
  const leadUniforms = locate(leadProgram, ['uColor'])

  gl.enable(gl.BLEND)
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE)
  gl.clearColor(0, 0, 0, 0)

  let frame = 0
  let running = true
  let lastSelection = Symbol('none')
  let lastStamp = 0
  const aspect = Math.max(0.3, size.width / Math.max(1, size.height))

  const draw = (timestamp) => {
    if (!running) return
    const view = viewRef.current
    // Frame-rate independent: a 144 Hz display turns at the same speed as a
    // 60 Hz one, and a background tab that throttles the loop does not jump.
    const nowMs = typeof timestamp === 'number' ? timestamp : performance.now()
    if (lastStamp === 0) lastStamp = nowMs
    const delta = Math.min(0.12, Math.max(0, (nowMs - lastStamp) / 1000))
    lastStamp = nowMs
    const animating = view.animate !== false
    const motionScale = reduced ? 0.5 : 1
    // The beat runs even when the spin is paused: the toggle says "spin", not
    // "animate". Reduced motion slows the beat inside heroMotion, never stops it.
    // Timestamp-driven: a throttled tab (or headless virtual time) still
    // finishes the collapse on schedule instead of inching forward per frame.
    const seconds = nowMs / 1000
    if (animating && view.dragging === false) view.yaw += delta * HERO_SPIN_RATE * motionScale
    const wanted = indexingRef.current === true
    if (wanted !== view.indexing) {
      if (wanted === true) {
        view.mode = 'indexing'
        view.sinceSec = seconds
      } else if (view.mode === 'indexing') {
        view.mode = 'recovering'
        view.sinceSec = seconds
      }
      view.indexing = wanted
    }
    const motion = heroMotion(seconds, { mode: view.mode === undefined ? 'idle' : view.mode, since: view.sinceSec === undefined ? 0 : view.sinceSec, reduced })
    if (motion.mode === 'idle' && view.mode !== undefined && view.mode !== 'idle') view.mode = 'idle'
    const now = seconds * motionScale
    const matrix = rotationMatrix(view.yaw, view.pitch)
    const pulse = motion.pulse
    const breath = motion.scale
    // Reduced motion keeps the ripple's shape and cuts its travel, so the shell
    // still reads as a wave rather than freezing into a plain sphere.
    const waveGain = reduced ? HERO_WAVE.reducedGain : 1
    // A new graph (first load, project switch, kind filter) replaces the payload
    // object; the buffers are refilled here, inside the loop, so the sphere
    // appears the moment the data does instead of waiting for a resize.
    if (dataRef.current !== uploaded) {
      uploaded = dataRef.current
      upload()
      lastSelection = Symbol('none')
    }
    if (canvasRef.current && canvasRef.current.dataset) {
      canvasRef.current.dataset.yaw = view.yaw.toFixed(3)
      canvasRef.current.dataset.animating = animating ? '1' : '0'
      canvasRef.current.dataset.pulse = Number(breath).toFixed(4)
      canvasRef.current.dataset.glow = Number(pulse).toFixed(4)
      canvasRef.current.dataset.mode = motion.mode
      canvasRef.current.dataset.chaos = Number(motion.chaos || 0).toFixed(3)
      // Two antipodal probes, so a browser can measure that the shell ripples
      // rather than scaling: these are the radii the shader is using this frame.
      canvasRef.current.dataset.wave = heroWave([1, 0, 0], now, { reduced }).radius.toFixed(4)
      canvasRef.current.dataset.waveOpposite = heroWave([-1, 0, 0], now, { reduced }).radius.toFixed(4)
    }

    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.clear(gl.COLOR_BUFFER_BIT)

    // Hot core.
    gl.useProgram(glowProgram)
    gl.uniform3f(glowUniforms.uColor, 0.443, 0.439, 1.0)
    gl.uniform1f(glowUniforms.uPulse, pulse)
    gl.uniform1f(glowUniforms.uCore, 0.82 + motion.glow * 0.5)
    gl.uniform1f(glowUniforms.uAspect, aspect)
    gl.bindBuffer(gl.ARRAY_BUFFER, cornerBuffer)
    const corner = gl.getAttribLocation(glowProgram, 'aCorner')
    gl.enableVertexAttribArray(corner)
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0)
    gl.drawArrays(gl.TRIANGLES, 0, 6)

    // Edge lattice: a sparse, dim web between shell points.
    gl.useProgram(lineProgram)
    gl.uniformMatrix3fv(lineUniforms.uRot, false, matrix)
    gl.uniform1f(lineUniforms.uZoom, view.zoom)
    gl.uniform1f(lineUniforms.uAspect, aspect)
    gl.uniform1f(lineUniforms.uFit, HERO_FIT)
    gl.uniform1f(lineUniforms.uTime, now)
    gl.uniform1f(lineUniforms.uWave, waveGain)
    gl.uniform4f(lineUniforms.uColor, 0.545, 0.576, 0.620, 0.10 + motion.glow * 0.10)
    gl.bindBuffer(gl.ARRAY_BUFFER, edgeBuffer)
    const linePos = gl.getAttribLocation(lineProgram, 'aPos')
    gl.enableVertexAttribArray(linePos)
    gl.vertexAttribPointer(linePos, 3, gl.FLOAT, false, 0, 0)
    const data = dataRef.current
    if (data.edgePositions.length >= 6) gl.drawArrays(gl.LINES, 0, data.edgePositions.length / 3)

    // Orbit rings: one thin ellipse per ring, dimmer than the lattice.
    ringBuffers.forEach((buffer, index) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
      gl.vertexAttribPointer(linePos, 3, gl.FLOAT, false, 0, 0)
    gl.uniform4f(lineUniforms.uColor, index === 0 ? 0.443 : 0.545, index === 0 ? 0.439 : 0.576, index === 0 ? 1.0 : 0.620, (index === 0 ? 0.55 : 0.40) * (0.55 + motion.glow * 0.6))
      gl.drawArrays(gl.LINE_LOOP, 0, 128)
    })

    // Shell points.
    gl.useProgram(pointProgram)
    gl.uniformMatrix3fv(pointUniforms.uRot, false, matrix)
    gl.uniform1f(pointUniforms.uTime, now)
    gl.uniform1f(pointUniforms.uSize, 6.2 * dpr * motion.size)
    gl.uniform1f(pointUniforms.uFade, 1)
    gl.uniform1f(pointUniforms.uZoom, view.zoom)
    gl.uniform1f(pointUniforms.uAspect, aspect)
    gl.uniform1f(pointUniforms.uFit, HERO_FIT)
    gl.uniform1f(pointUniforms.uBreath, breath)
    gl.uniform1f(pointUniforms.uPulse, pulse)
    gl.uniform1f(pointUniforms.uChaos, motion.chaos || 0)
    gl.uniform1f(pointUniforms.uWave, waveGain)
    const posAttr = gl.getAttribLocation(pointProgram, 'aPos')
    gl.bindBuffer(gl.ARRAY_BUFFER, pointBuffers.pos)
    gl.enableVertexAttribArray(posAttr)
    gl.vertexAttribPointer(posAttr, 3, gl.FLOAT, false, 0, 0)
    const randAttr = gl.getAttribLocation(pointProgram, 'aRand')
    gl.bindBuffer(gl.ARRAY_BUFFER, pointBuffers.rand)
    gl.enableVertexAttribArray(randAttr)
    gl.vertexAttribPointer(randAttr, 1, gl.FLOAT, false, 0, 0)
    const kindAttr = gl.getAttribLocation(pointProgram, 'aKind')
    gl.bindBuffer(gl.ARRAY_BUFFER, pointBuffers.kind)
    gl.enableVertexAttribArray(kindAttr)
    gl.vertexAttribPointer(kindAttr, 1, gl.FLOAT, false, 0, 0)
    const colourAttr = gl.getAttribLocation(pointProgram, 'aColour')
    gl.bindBuffer(gl.ARRAY_BUFFER, pointBuffers.colour)
    gl.enableVertexAttribArray(colourAttr)
    gl.vertexAttribPointer(colourAttr, 3, gl.FLOAT, false, 0, 0)
    // The bold marker is a per-point mask, re-uploaded only when the selection
    // changes, so orbiting stays a uniform update.
    if (lastSelection !== selectedRef.current) {
      gl.bindBuffer(gl.ARRAY_BUFFER, pointBuffers.sel)
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, heroSelectionMask(data, selectedRef.current))
      lastSelection = selectedRef.current
    }
    const selAttr = gl.getAttribLocation(pointProgram, 'aSel')
    gl.bindBuffer(gl.ARRAY_BUFFER, pointBuffers.sel)
    gl.enableVertexAttribArray(selAttr)
    gl.vertexAttribPointer(selAttr, 1, gl.FLOAT, false, 0, 0)
    gl.drawArrays(gl.POINTS, 0, data.count)

    // Dust: the same shell, smaller and dimmer, so the sphere has body.
    if (data.dustCount > 0) {
      gl.uniform1f(pointUniforms.uSize, 2.2 * dpr * motion.size)
      gl.uniform1f(pointUniforms.uFade, 0.36)
      gl.bindBuffer(gl.ARRAY_BUFFER, dustBuffers.pos)
      gl.vertexAttribPointer(posAttr, 3, gl.FLOAT, false, 0, 0)
      gl.bindBuffer(gl.ARRAY_BUFFER, dustBuffers.rand)
      gl.vertexAttribPointer(randAttr, 1, gl.FLOAT, false, 0, 0)
      gl.bindBuffer(gl.ARRAY_BUFFER, dustBuffers.kind)
      gl.vertexAttribPointer(kindAttr, 1, gl.FLOAT, false, 0, 0)
      gl.bindBuffer(gl.ARRAY_BUFFER, dustBuffers.colour)
      gl.vertexAttribPointer(colourAttr, 3, gl.FLOAT, false, 0, 0)
      gl.bindBuffer(gl.ARRAY_BUFFER, dustBuffers.kind)
      gl.vertexAttribPointer(selAttr, 1, gl.FLOAT, false, 0, 0)
      gl.drawArrays(gl.POINTS, 0, data.dustCount)
      gl.uniform1f(pointUniforms.uFade, 1)
    }

    // Selection leader: core -> selected node, drawn bright and last among the
    // thin lines so it reads over the lattice and the orbit rings.
    const selectedLeader = heroLeader(data, selectedRef.current, matrix, view.zoom, aspect)
    if (selectedLeader !== null) {
      gl.useProgram(leadProgram)
      gl.uniform4f(leadUniforms.uColor, 0.510, 0.561, 1.0, 0.85)
      gl.bindBuffer(gl.ARRAY_BUFFER, leaderBuffer)
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array([selectedLeader.from[0], selectedLeader.from[1], selectedLeader.to[0], selectedLeader.to[1]]))
      const selectedPos = gl.getAttribLocation(leadProgram, 'aPos')
      gl.enableVertexAttribArray(selectedPos)
      gl.vertexAttribPointer(selectedPos, 2, gl.FLOAT, false, 0, 0)
      gl.drawArrays(gl.LINES, 0, 2)
    }

    // Leaders from the four hub chips to their node on the sphere.
    gl.useProgram(leadProgram)
    gl.uniform4f(leadUniforms.uColor, 0.545, 0.576, 0.620, 0.14)
    const leaderData = new Float32Array(8)
    const hubs = data.hubs.slice(0, 4)
    for (let index = 0; index < hubs.length; index += 1) {
      const nodeIndex = data.ids.indexOf(hubs[index].id)
      if (nodeIndex < 0) continue
      const point = projectHero(
        [data.positions[nodeIndex * 3], data.positions[nodeIndex * 3 + 1], data.positions[nodeIndex * 3 + 2]],
        matrix,
        view.zoom,
        aspect,
      )
      const anchor = CHIP_ANCHORS[index]
      leaderData[index * 4] = point.x
      leaderData[index * 4 + 1] = point.y
      leaderData[index * 4 + 2] = (anchor.x / 100) * 2 - 1
      leaderData[index * 4 + 3] = 1 - (anchor.y / 100) * 2
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, leaderBuffer)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, leaderData)
    const leadPos = gl.getAttribLocation(leadProgram, 'aPos')
    gl.enableVertexAttribArray(leadPos)
    gl.vertexAttribPointer(leadPos, 2, gl.FLOAT, false, 0, 0)
    gl.drawArrays(gl.LINES, 0, hubs.length * 2)

    frame = requestAnimationFrame(draw)
  }
  frame = requestAnimationFrame(draw)

  const onVisibility = () => {
    if (typeof document === 'undefined') return
    if (document.hidden === true) {
      running = false
      cancelAnimationFrame(frame)
    } else if (!running) {
      running = true
      frame = requestAnimationFrame(draw)
    }
  }
  if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('visibilitychange', onVisibility)
  return () => {
    running = false
    cancelAnimationFrame(frame)
    if (typeof document !== 'undefined' && document.removeEventListener) document.removeEventListener('visibilitychange', onVisibility)
    // A resize re-runs this function; without deleting, every window resize
    // would leave another four programs and six buffers on the GPU.
    for (const program of [pointProgram, lineProgram, glowProgram, leadProgram]) gl.deleteProgram(program)
    for (const buffer of [pointBuffers.pos, pointBuffers.rand, pointBuffers.kind, pointBuffers.colour, pointBuffers.sel, dustBuffers.pos, dustBuffers.rand, dustBuffers.kind, dustBuffers.colour, edgeBuffer, leaderBuffer, cornerBuffer, ...ringBuffers]) gl.deleteBuffer(buffer)
  }
}

function runCanvas2d(context, canvas, size, canvasRef, viewRef, dataRef, selectedRef, indexingRef, reduced, dpr) {
  let frame = 0
  let running = true
  let lastStamp = 0
  const draw = (timestamp) => {
    if (!running) return
    const view = viewRef.current
    const nowMs = typeof timestamp === 'number' ? timestamp : performance.now()
    if (lastStamp === 0) lastStamp = nowMs
    const delta = Math.min(0.12, Math.max(0, (nowMs - lastStamp) / 1000))
    lastStamp = nowMs
    const animating = view.animate !== false
    const motionScale = reduced ? 0.5 : 1
    // Timestamp-driven: a throttled tab (or headless virtual time) still
    // finishes the collapse on schedule instead of inching forward per frame.
    const seconds = nowMs / 1000
    if (animating && view.dragging === false) view.yaw += delta * HERO_SPIN_RATE * motionScale
    const wanted = indexingRef.current === true
    if (wanted !== view.indexing) {
      if (wanted === true) {
        view.mode = 'indexing'
        view.sinceSec = seconds
      } else if (view.mode === 'indexing') {
        view.mode = 'recovering'
        view.sinceSec = seconds
      }
      view.indexing = wanted
    }
    const motion = heroMotion(seconds, { mode: view.mode === undefined ? 'idle' : view.mode, since: view.sinceSec === undefined ? 0 : view.sinceSec, reduced })
    if (motion.mode === 'idle' && view.mode !== undefined && view.mode !== 'idle') view.mode = 'idle'
    const now = seconds * motionScale
    const matrix = rotationMatrix(view.yaw, view.pitch)
    const breath = motion.scale
    const aspect = Math.max(0.3, size.width / Math.max(1, size.height))
    if (canvasRef.current && canvasRef.current.dataset) {
      canvasRef.current.dataset.yaw = view.yaw.toFixed(3)
      canvasRef.current.dataset.animating = animating ? '1' : '0'
      canvasRef.current.dataset.pulse = Number(breath).toFixed(4)
      canvasRef.current.dataset.glow = Number(motion.pulse).toFixed(4)
      canvasRef.current.dataset.mode = motion.mode
      canvasRef.current.dataset.chaos = Number(motion.chaos || 0).toFixed(3)
      canvasRef.current.dataset.wave = heroWave([1, 0, 0], now, { reduced }).radius.toFixed(4)
      canvasRef.current.dataset.waveOpposite = heroWave([-1, 0, 0], now, { reduced }).radius.toFixed(4)
    }
    context.setTransform(dpr, 0, 0, dpr, 0, 0)
    context.clearRect(0, 0, size.width, size.height)
    const cx = size.width / 2
    const cy = size.height / 2
    const radius = Math.min(size.width, size.height) * 0.42
    // The core is a light source, not a brand moment: neutral white, low alpha,
    // so it reads as depth behind the shell instead of a coloured halo.
    const glow = context.createRadialGradient(cx, cy, 0, cx, cy, radius * (0.95 + motion.glow * 0.3))
    glow.addColorStop(0, `rgba(232,235,239,${(0.10 + motion.pulse * 0.10).toFixed(3)})`)
    glow.addColorStop(0.35, `rgba(232,235,239,${(0.03 + motion.pulse * 0.04).toFixed(3)})`)
    glow.addColorStop(1, 'rgba(232,235,239,0)')
    context.fillStyle = glow
    context.fillRect(0, 0, size.width, size.height)
    const data = dataRef.current
    const selected = heroSelectedIndex(data, selectedRef.current)
    const waveGain = reduced ? HERO_WAVE.reducedGain : 1
    if (selected >= 0) {
      const anchor = heroWave(
        [data.positions[selected * 3], data.positions[selected * 3 + 1], data.positions[selected * 3 + 2]],
        now,
        { reduced },
      )
      const point = projectHero(
        [
          data.positions[selected * 3] * breath * anchor.radius,
          data.positions[selected * 3 + 1] * breath * anchor.radius,
          data.positions[selected * 3 + 2] * breath * anchor.radius,
        ],
        matrix,
        view.zoom,
        aspect,
      )
      context.globalAlpha = 0.85
      context.strokeStyle = ACCENTS['accent-hi']
      context.lineWidth = 1
      context.beginPath()
      context.moveTo(cx, cy)
      context.lineTo(cx + point.x * radius, cy + point.y * radius)
      context.stroke()
    }
    for (let index = 0; index < data.count; index += 1) {
      // The same ripple the vertex shader applies, so the fallback renderer is
      // the same sphere and not a plain breathing one.
      const wave = heroWave(
        [data.positions[index * 3], data.positions[index * 3 + 1], data.positions[index * 3 + 2]],
        now,
        { reduced },
      )
      const point = projectHero(
        [
          data.positions[index * 3] * breath * wave.radius,
          data.positions[index * 3 + 1] * breath * wave.radius,
          data.positions[index * 3 + 2] * breath * wave.radius,
        ],
        matrix,
        view.zoom,
        aspect,
      )
      const x = cx + point.x * radius
      const y = cy + point.y * radius
      const isSelected = index === selected
      const twinkle = reduced ? 1 : 0.7 + 0.3 * Math.sin(now * (0.9 + data.random[index] * 2.2) + data.random[index] * 31.4)
      const chaos = motion.chaos || 0
      const flicker = 1 + chaos * (Math.sin(now * (6 + data.random[index] * 17) + data.random[index] * 97) * 0.5)
      const sizePx = ((0.9 + data.random[index] * 1.5) / point.depth) * twinkle * flicker * (0.88 + motion.pulse * 0.32) * wave.size * (isSelected ? 3.4 : 1)
      context.globalAlpha = isSelected ? 1 : Math.max(0.2, (0.85 / point.depth) * twinkle * (0.72 + motion.pulse * 0.45) * flicker)
      context.fillStyle = isSelected ? '#ffffff' : kindCss(data, index)
      context.beginPath()
      context.arc(x, y, sizePx, 0, Math.PI * 2)
      context.fill()
    }
    context.globalAlpha = 1
    frame = requestAnimationFrame(draw)
  }
  frame = requestAnimationFrame(draw)
  return () => {
    running = false
    cancelAnimationFrame(frame)
  }
}
