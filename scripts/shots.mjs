// Render the preview board with headless Chromium.
//
//   node scripts/shots.mjs [previewDir] [mediaDir]
//
// Uses the Playwright-bundled headless shell when it is present (no dependency
// is added to the package); set LOOM_CHROME to point at another binary.
//
// The hero is WebGL2, so these shots deliberately keep GL enabled and route it
// through ANGLE's software rasteriser: --disable-gpu would flatten the sphere to
// its Canvas2D fallback and the screenshots would stop matching the real panel.

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'

const previewDir = resolve(process.argv[2] ?? 'docs/preview')
const mediaDir = resolve(process.argv[3] ?? 'docs/media')

const SCENES = [
  { label: 'board', query: '', budgetMs: 9000, width: 1440, height: 900 },
  { label: 'board-wide', query: '', budgetMs: 9000, width: 1680, height: 1000 },
  { label: 'board-inspect', query: 'scene=inspect', budgetMs: 12000, width: 1440, height: 900 },
  { label: 'board-selected', query: 'scene=select', budgetMs: 12000, width: 1440, height: 900 },
  { label: 'board-dossier', query: 'scene=dossier', budgetMs: 12000, width: 1440, height: 900 },
  { label: 'board-traces', query: 'scene=traces', budgetMs: 12000, width: 1440, height: 900 },
  { label: 'board-picker', query: 'scene=picker', budgetMs: 12000, width: 1440, height: 900 },
  // Browse with the host chooser composed: the shot proves the returned path
  // lands in the field and reaches the inspect route. The OS dialog itself is a
  // native window and cannot appear in a page screenshot.
  { label: 'board-browse', query: 'scene=browse&native=1', budgetMs: 12000, width: 1440, height: 900 },
  // The capture's project answers like a run in flight, so this frame is the
  // real collapse path, not a posed one.
  { label: 'board-indexing', query: 'indexing=1', budgetMs: 12000, width: 1440, height: 900 },
  { label: 'board-narrow', query: 'frame=900', budgetMs: 9000, width: 900, height: 1000 },
]

function findChrome() {
  if (process.env.LOOM_CHROME !== undefined && existsSync(process.env.LOOM_CHROME)) return process.env.LOOM_CHROME
  const cache = join(homedir(), 'AppData', 'Local', 'ms-playwright')
  if (existsSync(cache)) {
    const candidates = readdirSync(cache)
      .filter((name) => name.startsWith('chromium_headless_shell-') || name.startsWith('chromium-'))
      .sort()
      .reverse()
    for (const name of candidates) {
      const dir = join(cache, name)
      const binary = name.startsWith('chromium_headless_shell-')
        ? join(dir, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe')
        : join(dir, 'chrome-win64', 'chrome.exe')
      if (existsSync(binary)) return binary
    }
  }
  for (const path of [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
  ]) {
    if (existsSync(path)) return path
  }
}

const chrome = findChrome()
if (chrome === undefined) {
  console.error('no Chromium found; set LOOM_CHROME to a chrome/headless-shell binary')
  process.exit(1)
}
const page = pathToFileURL(join(previewDir, 'index.html')).href
mkdirSync(mediaDir, { recursive: true })

function shoot({ label, query, budgetMs, width, height }) {
  const name = label.toLowerCase().replace(/[^a-z0-9]+/g, '-')
  const out = join(mediaDir, `${name}.png`)
  rmSync(out, { force: true })
  const args = [
    '--headless',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--force-device-scale-factor=2',
    `--window-size=${width},${height}`,
    `--virtual-time-budget=${budgetMs}`,
    `--screenshot=${out}`,
    `${page}${query === '' ? '' : `?${query}`}`,
  ]
  if (chrome.endsWith('chrome-headless-shell.exe')) args.shift()
  try {
    execFileSync(chrome, args, { stdio: 'pipe', timeout: 120_000 })
  } catch (error) {
    console.error(`shot failed for ${label}: ${String(error.stderr ?? error.message).slice(0, 400)}`)
    return
  }
  const size = existsSync(out) ? statSync(out).size : 0
  console.log(`${label.padEnd(16)} ${out} ${(size / 1024).toFixed(1)} KB`)
}

for (const scene of SCENES) shoot(scene)
