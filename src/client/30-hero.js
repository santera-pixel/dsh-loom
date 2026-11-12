// Loom client — the hero sphere component.

const HERO_VERTEX = `
attribute vec3 aPos;
attribute float aRand;
attribute float aKind;
uniform mat3 uRot;
uniform float uTime;
uniform float uSize;
uniform float uZoom;
uniform float uAspect;
uniform float uFit;
varying float vGlow;
varying float vKind;
void main() {
  vec3 p = uRot * aPos;
  float depth = 1.0 + p.z * 0.35;
  gl_Position = vec4(vec2(p.x / depth / uAspect, p.y / depth) * uZoom * uFit, 0.0, 1.0);
  float twinkle = 0.78 + 0.22 * sin(uTime * (0.9 + aRand * 2.2) + aRand * 31.4);
  gl_PointSize = uSize * (0.62 + aRand * 1.25) * twinkle / depth;
  vGlow = twinkle;
  vKind = aKind;
}
`

const HERO_FRAGMENT = `
precision mediump float;
varying float vGlow;
varying float vKind;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d);
  if (r > 0.5) discard;
  float core = smoothstep(0.5, 0.0, r);
  vec3 ink = mix(vec3(0.94, 0.97, 1.00), vec3(1.0, 0.34, 0.68), clamp(vKind * 1.4, 0.0, 1.0));
  float alpha = core * (0.62 + vGlow * 0.38);
  gl_FragColor = vec4(ink * (1.0 + core * 1.35), alpha);
}
`

const LINE_VERTEX = `
attribute vec3 aPos;
uniform mat3 uRot;
uniform float uZoom;
uniform float uAspect;
uniform float uFit;
void main() {
  vec3 p = uRot * aPos;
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
uniform float uAspect;
void main() {
  float d = length(vUv * vec2(uAspect, 1.0));
  float halo = smoothstep(0.88, 0.0, d);
  float core = smoothstep(0.17, 0.0, d);
  float alpha = halo * halo * halo * 0.13 + core * 0.46;
  vec3 ink = mix(vec3(1.0, 0.88, 0.95), uColor, smoothstep(0.0, 0.17, d));
  gl_FragColor = vec4(ink * (0.85 + uPulse * 0.4), alpha * (0.85 + uPulse * 0.15));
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
  { x: 80, y: 76 },
  { x: 19, y: 80 },
]
const CHIP_ACCENTS = ['#ff2d95', '#22d3ee', '#a78bfa', '#f59e0b']

/**
 * The sphere. One WebGL2 pass draws a glow core, a sparse edge lattice and the
 * pulsing shell; the same geometry is drawn on a 2D context when WebGL2 is not
 * available, so the hero degrades instead of disappearing.
 */
function HeroSphere({ nodes, edges, selected, onSelect }) {
  const wrapRef = React.useRef(null)
  const canvasRef = React.useRef(null)
  const glRef = React.useRef(null)
  const [size, setSize] = React.useState({ width: 640, height: 400 })
  const [renderer, setRenderer] = React.useState('pending')
  const data = React.useMemo(() => heroData(nodes || [], edges || []), [nodes, edges])
  const viewRef = React.useRef({ yaw: 0.6, pitch: 0.22, zoom: 1, dragging: false, lx: 0, ly: 0, userMoved: false })
  const dataRef = React.useRef(data)
  dataRef.current = data
  const selectedRef = React.useRef(selected)
  selectedRef.current = selected
  const onSelectRef = React.useRef(onSelect)
  onSelectRef.current = onSelect

  React.useEffect(() => {
    const element = wrapRef.current
    if (!element || typeof element.getBoundingClientRect !== 'function') return undefined
    const measure = () => {
      const rect = element.getBoundingClientRect()
      const width = Math.round(rect.width) || 640
      const height = Math.round(rect.height) || 400
      setSize((previous) => (previous.width === width && previous.height === height ? previous : { width, height }))
    }
    measure()
    if (typeof window !== 'undefined' && typeof window.ResizeObserver === 'function') {
      const observer = new window.ResizeObserver(measure)
      observer.observe(element)
      return () => observer.disconnect()
    }
    return undefined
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
        return runWebgl(gl, canvas, size, canvasRef, viewRef, dataRef, selectedRef, onSelectRef, reduced, dpr)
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
    return runCanvas2d(context2d, canvas, size, canvasRef, viewRef, dataRef, selectedRef, onSelectRef, reduced, dpr)
  }, [size.width, size.height])

  const anchors = data.hubs.map((hub, index) => ({ hub, ...CHIP_ANCHORS[index % CHIP_ANCHORS.length], accent: CHIP_ACCENTS[index % CHIP_ACCENTS.length] }))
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
              className: 'loom-chip',
              style: { left: `${anchor.x}%`, top: `${anchor.y}%`, '--accent': anchor.accent },
              title: `${anchor.hub.name} · ${anchor.hub.degree} edges`,
              onClick: () => onSelectRef.current && onSelectRef.current(anchor.hub.id),
            },
            h('i', null),
            h('span', null, anchor.hub.name),
            h('em', { style: { color: '#5b6575', fontStyle: 'normal' } }, String(anchor.hub.degree)),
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
      ),
      h(
        'div',
        { className: 'loom-hero-legend' },
        [['Function', '#ff2d95'], ['File', '#22d3ee'], ['Class', '#a3e635'], ['other', '#94a3b8']].map(([label, colour]) =>
          h('span', { key: label, style: { color: colour } }, h('i', null), label),
        ),
      ),
    ),
  )
}

function runWebgl(gl, canvas, size, canvasRef, viewRef, dataRef, selectedRef, reduced, dpr) {
  const pointProgram = linkProgram(gl, HERO_VERTEX, HERO_FRAGMENT)
  const lineProgram = linkProgram(gl, LINE_VERTEX, LINE_FRAGMENT)
  const glowProgram = linkProgram(gl, GLOW_VERTEX, GLOW_FRAGMENT)
  const leadProgram = linkProgram(gl, LEAD_VERTEX, LINE_FRAGMENT)

  const pointBuffers = { pos: gl.createBuffer(), rand: gl.createBuffer(), kind: gl.createBuffer() }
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
    gl.bindBuffer(gl.ARRAY_BUFFER, edgeBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, data.edgePositions, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, leaderBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(8), gl.DYNAMIC_DRAW)
  }
  upload()

  const locate = (program, names) => {
    const result = {}
    for (const name of names) result[name] = gl.getUniformLocation(program, name)
    return result
  }
  const pointUniforms = locate(pointProgram, ['uRot', 'uTime', 'uSize', 'uZoom', 'uAspect', 'uFit'])
  const lineUniforms = locate(lineProgram, ['uRot', 'uZoom', 'uColor', 'uAspect', 'uFit'])
  const glowUniforms = locate(glowProgram, ['uColor', 'uPulse', 'uAspect'])
  const leadUniforms = locate(leadProgram, ['uColor'])

  gl.enable(gl.BLEND)
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE)
  gl.clearColor(0, 0, 0, 0)

  let frame = 0
  let running = true
  const started = typeof performance !== 'undefined' ? performance.now() : 0
  const aspect = Math.max(0.3, size.width / Math.max(1, size.height))

  const draw = () => {
    if (!running) return
    const view = viewRef.current
    const now = reduced ? 0 : (performance.now() - started) / 1000
    if (!reduced && view.dragging === false) view.yaw += 0.0016
    const matrix = rotationMatrix(view.yaw, view.pitch)
    const pulse = 0.5 + 0.5 * Math.sin(now * 1.5)

    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.clear(gl.COLOR_BUFFER_BIT)

    // Hot core.
    gl.useProgram(glowProgram)
    gl.uniform3f(glowUniforms.uColor, 1.0, 0.18, 0.55)
    gl.uniform1f(glowUniforms.uPulse, pulse)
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
    gl.uniform4f(lineUniforms.uColor, 0.30, 0.62, 0.80, 0.10)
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
      gl.uniform4f(lineUniforms.uColor, index === 0 ? 0.55 : 0.95, index === 0 ? 0.85 : 0.45, index === 0 ? 1.0 : 0.75, index === 0 ? 0.5 : 0.38)
      gl.drawArrays(gl.LINE_LOOP, 0, 128)
    })

    // Shell points.
    gl.useProgram(pointProgram)
    gl.uniformMatrix3fv(pointUniforms.uRot, false, matrix)
    gl.uniform1f(pointUniforms.uTime, now)
    gl.uniform1f(pointUniforms.uSize, 6.2 * dpr)
    gl.uniform1f(pointUniforms.uZoom, view.zoom)
    gl.uniform1f(pointUniforms.uAspect, aspect)
    gl.uniform1f(pointUniforms.uFit, HERO_FIT)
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
    gl.drawArrays(gl.POINTS, 0, data.count)

    // Leaders from the four hub chips to their node on the sphere.
    gl.useProgram(leadProgram)
    gl.uniform4f(leadUniforms.uColor, 0.62, 0.70, 0.82, 0.16)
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
  }
}

function runCanvas2d(context, canvas, size, canvasRef, viewRef, dataRef, selectedRef, reduced, dpr) {
  let frame = 0
  let running = true
  const draw = () => {
    if (!running) return
    const view = viewRef.current
    if (!reduced && view.dragging === false) view.yaw += 0.0016
    const matrix = rotationMatrix(view.yaw, view.pitch)
    const aspect = Math.max(0.3, size.width / Math.max(1, size.height))
    context.setTransform(dpr, 0, 0, dpr, 0, 0)
    context.clearRect(0, 0, size.width, size.height)
    const cx = size.width / 2
    const cy = size.height / 2
    const radius = Math.min(size.width, size.height) * 0.42
    const glow = context.createRadialGradient(cx, cy, 0, cx, cy, radius * 1.1)
    glow.addColorStop(0, 'rgba(255,45,149,0.55)')
    glow.addColorStop(0.35, 'rgba(255,45,149,0.12)')
    glow.addColorStop(1, 'rgba(255,45,149,0)')
    context.fillStyle = glow
    context.fillRect(0, 0, size.width, size.height)
    const data = dataRef.current
    for (let index = 0; index < data.count; index += 1) {
      const point = projectHero(
        [data.positions[index * 3], data.positions[index * 3 + 1], data.positions[index * 3 + 2]],
        matrix,
        view.zoom,
        aspect,
      )
      const x = cx + point.x * radius
      const y = cy + point.y * radius
      const sizePx = (0.9 + data.random[index] * 1.5) / point.depth
      context.globalAlpha = Math.max(0.25, 0.85 / point.depth)
      context.fillStyle = data.kinds[index] > 0.45 ? '#ff2d95' : '#dbe4f0'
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
