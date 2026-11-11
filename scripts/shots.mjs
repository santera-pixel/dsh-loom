// Render the preview page for every panel tab with headless Chromium.
//
//   node scripts/shots.mjs [previewDir] [mediaDir]
//
// Uses the Playwright-bundled headless shell when it is present (no dependency
// is added to the package); set LOOM_CHROME to point at another binary.

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'

const previewDir = resolve(process.argv[2] ?? 'docs/preview')
const mediaDir = resolve(process.argv[3] ?? 'docs/media')
const TABS = ['Overview', 'Search', 'Outline', 'Trace', 'Architecture', 'Graph', 'Schema', 'ADR', 'Settings']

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
  return undefined
}

const chrome = findChrome()
if (chrome === undefined) {
  console.error('no Chromium found; set LOOM_CHROME to a chrome/headless-shell binary')
  process.exit(1)
}
const page = pathToFileURL(join(previewDir, 'index.html')).href
mkdirSync(mediaDir, { recursive: true })

function shoot(label, query, budgetMs, width = 1400) {
  const name = label.toLowerCase().replace(/[^a-z0-9]+/g, '-')
  const out = join(mediaDir, `${name}.png`)
  rmSync(out, { force: true })
  const args = [
    '--headless',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--force-device-scale-factor=2',
    `--window-size=${width},880`,
    `--virtual-time-budget=${budgetMs}`,
    `--screenshot=${out}`,
    `${page}?${query}`,
  ]
  if (chrome.endsWith('chrome-headless-shell.exe')) args.shift()
  try {
    execFileSync(chrome, args, { stdio: 'pipe', timeout: 90_000 })
  } catch (error) {
    console.error(`shot failed for ${label}: ${String(error.stderr ?? error.message).slice(0, 400)}`)
    return
  }
  const size = existsSync(out) ? statSync(out).size : 0
  console.log(`${label.padEnd(14)} ${out} ${(size / 1024).toFixed(1)} KB`)
}

for (const tab of TABS) shoot(tab, `tab=${tab}`, 6000)

// The same graph through the 2.5D camera.
shoot('Graph 3D', 'tab=Graph&view=3d', 9000)

// The index form with a real preview, so the "any folder indexes" state is visible.
shoot('Overview Form', 'tab=Overview&form=1', 7000)

// The shell: the project switcher menu, and the command palette over the panel.
shoot('Projects', 'tab=Overview&switch=1', 7000)
shoot('Palette', 'tab=Overview&palette=1', 7000)

// The narrow panel: the rail collapses and nothing overflows sideways.
shoot('Narrow', 'tab=Search', 7000, 900)
