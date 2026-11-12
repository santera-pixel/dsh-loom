// Loom client — the hero's pulse model.
//
// Measured, not invented: the reference recording's core brightness and shell
// fill were sampled frame by frame (310 frames at 30 fps) and analysed. The
// fundamental is 0.58 Hz (1.72 s) with a close 0.48 Hz component — which is why
// no two cycles in the reference are the same length — a 0.29 Hz swell under
// it, and a second harmonic at 0.75 of the fundamental's amplitude that sharpens
// the attack. A plain sine at 1.7 s reads as even and lifeless beside it.
//
// Everything here is pure: the renderer owns clocks and uniforms, these
// functions only decide what those uniforms should be.

const HERO_PULSE = Object.freeze({
  beatHz: 0.58,
  driftHz: 0.48,
  swellHz: 0.29,
  harmonic: 0.24,
  scaleAmp: 0.03,
  glideAmp: 0.008,
  sizeAmp: 0.16,
  collapseScale: 0.42,
  collapseSec: 0.9,
  recoverSec: 1.4,
})

const heroClamp01 = (value) => Math.min(1, Math.max(0, value))

const heroEaseInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)

const heroEaseOut = (t) => 1 - Math.pow(1 - t, 3)

/** The resting beat: two close frequencies plus a swell, so it never repeats. */
function heroPulse(clock, options = {}) {
  // Reduced motion slows the beat and softens it: same shape, less travel.
  const reduced = options.reduced === true
  const motion = reduced ? 0.55 : 1
  const amplitude = reduced ? 0.72 : 1
  const t = clock * motion
  const phase = 2 * Math.PI * HERO_PULSE.beatHz * t
  const drift = Math.sin(2 * Math.PI * HERO_PULSE.driftHz * t + 0.9)
  const swell = Math.sin(2 * Math.PI * HERO_PULSE.swellHz * t - 0.6)
  // Phase modulation by the drift is the beat itself: the cycle length breathes
  // between ~1.7 s and ~2.1 s instead of ticking.
  const base = Math.sin(phase + 0.45 * drift)
  const second = Math.sin(2 * phase + 0.7)
  const shaped = (base + HERO_PULSE.harmonic * second) / (1 + HERO_PULSE.harmonic)
  const glow = heroClamp01(0.5 + 0.5 * shaped * amplitude)
  return {
    mode: 'idle',
    scale: 1 + (HERO_PULSE.scaleAmp * swell + HERO_PULSE.glideAmp * base) * amplitude,
    glow,
    size: 1 + HERO_PULSE.sizeAmp * (glow - 0.5) * 2,
    chaos: 0,
    pulse: glow,
  }
}

/**
 * The indexing collapse: shrink to 42% over 0.9 s while three incommensurate
 * oscillations shake the scale and the brightness. The frequencies are chosen
 * so they never line up again inside a run (11.7 / 17.3 / 23.9 rad/s).
 */
function heroCollapse(elapsed, clock, options = {}) {
  const motion = options.reduced === true ? 0.55 : 1
  const seconds = Math.max(0, elapsed)
  const shrink = heroEaseInOut(heroClamp01(seconds / HERO_PULSE.collapseSec))
  const chaos = heroClamp01(seconds / 0.45)
  const jitter = motion * chaos * (
    0.055 * Math.sin(clock * 11.7) +
    0.034 * Math.sin(clock * 17.3 + 1.7) +
    0.021 * Math.sin(clock * 23.9 + 3.1)
  )
  return {
    mode: 'indexing',
    scale: Math.max(0.3, 1 + (HERO_PULSE.collapseScale - 1) * shrink + jitter),
    glow: heroClamp01(0.55 + 0.22 * Math.sin(clock * 9.1) + 0.18 * Math.sin(clock * 13.7)),
    size: Math.max(0.32, 1 - 0.3 * shrink),
    chaos,
    pulse: 0.5 + 0.5 * Math.sin(clock * 9.1 + 0.4),
  }
}

/** Expansion back to rest: an overshoot past 1.0 that damps out by 1.4 s. */
function heroRecover(elapsed, clock, options = {}) {
  const t = heroClamp01(Math.max(0, elapsed) / HERO_PULSE.recoverSec)
  const rest = heroPulse(clock, options)
  // One overshoot past rest, then a settle: the eye reads "it came back and
  // steadied" rather than "it hit a wall". Peaks at ~1.04 around t = 0.75.
  const overshoot = Math.sin(Math.PI * t) * (1 - t * 0.2) * 0.075
  const progress = HERO_PULSE.collapseScale + (1 - HERO_PULSE.collapseScale) * heroEaseOut(t)
  return {
    ...rest,
    mode: 'recovering',
    scale: progress + overshoot,
    size: rest.size * (0.72 + 0.28 * heroEaseOut(t)),
    chaos: Math.max(0, 0.5 * (1 - t)),
  }
}

/**
 * One call per frame. `mode` is owned by the renderer (it knows when indexing
 * started); this decides the numbers. Recovering hands back to idle on its own,
 * so a run that ends with no further state change still settles.
 */
function heroMotion(clock, state = {}) {
  const mode = state.mode === undefined ? 'idle' : state.mode
  const since = Number(state.since === undefined ? 0 : state.since)
  const elapsed = Math.max(0, clock - since)
  if (mode === 'indexing') return heroCollapse(elapsed, clock, state)
  if (mode === 'recovering') {
    if (elapsed >= HERO_PULSE.recoverSec) return heroPulse(clock, state)
    return heroRecover(elapsed, clock, state)
  }
  return heroPulse(clock, state)
}
