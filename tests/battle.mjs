// Battle suite: the trees that break naive indexers.
//
// Junction loops, deep nesting, a file cap, unreadable folders, entries that
// vanish mid-walk, and unicode paths. Every case must end in a finished run
// with a diagnosis, never a hang, a crash, or a silent truncation.

import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, rm, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { createFakeCtx, callRoute, createChecker, waitFor } from './harness.mjs'

const run = promisify(execFile)
const checker = createChecker()
const base = await mkdtemp(join(tmpdir(), 'loom-battle-'))
const home = await mkdtemp(join(tmpdir(), 'loom-battle-home-'))
process.env.DSH_HOME = home
process.env.DSH_LOOM_VERSION = 'test'

const fake = createFakeCtx()
const host = await import('../lib/index.js')
host.apply(fake.ctx)
const route = fake.route()
const post = (url, body) => callRoute(route.handler, { method: 'POST', url, body })
const get = (url) => callRoute(route.handler, { method: 'GET', url })

/** Index a root and wait for the run to settle. */
async function indexAndWait(root, settings) {
  const started = Date.now()
  const accepted = await post('/dsh-loom/projects/index', settings === undefined ? { root } : { root, settings })
  if (accepted.status !== 202) return { accepted, elapsed: Date.now() - started }
  const id = accepted.json.project.id
  const settled = await waitFor(async () => {
    const status = await get(`/dsh-loom/projects/${encodeURIComponent(id)}`)
    const phase = status.json.run?.phase
    return phase !== undefined && ['done', 'failed', 'cancelled'].includes(phase) ? status.json : undefined
  }, { timeoutMs: 60000 })
  return { accepted, id, settled, elapsed: Date.now() - started }
}

const reasons = (project) => (Array.isArray(project.skipped) ? project.skipped : []).map((entry) => entry.reason)

try {
  await get('/dsh-loom/health')

  // ------------------------------------------------- junction loop ---
  {
    const root = join(base, 'loop-repo')
    await mkdir(join(root, 'src'), { recursive: true })
    await writeFile(join(root, 'src', 'a.js'), 'export function alpha() {\n  return 1\n}\n', 'utf8')
    let linked = false
    try {
      await run('cmd', ['/c', 'mklink', '/J', join(root, 'src', 'loop'), join(root, 'src')])
      linked = true
    } catch {
      linked = false
    }
    if (linked) {
      const result = await indexAndWait(root)
      const project = result.settled?.project ?? {}
      const loop = reasons(project).find((reason) => reason.startsWith('symlink loop'))
      checker.check('a junction loop finishes instead of hanging', result.settled?.run.phase === 'done', `${result.settled?.run.phase} in ${result.elapsed} ms`)
      checker.check('the loop is named, not just skipped', loop !== undefined && loop.includes('points back into'), String(loop))
      checker.check('the loop does not duplicate the file it points at', project.files === 1, `files=${project.files}`)
      checker.check('the loop finishes quickly', result.elapsed < 20000, `${result.elapsed} ms`)
      const preview = await get(`/dsh-loom/projects/inspect?root=${encodeURIComponent(root)}`)
      const previewNotes = Array.isArray(preview.json.warnings) ? preview.json.warnings.join(' | ') : ''
      checker.check('the preview warns about the symlink before indexing', /symlink/.test(previewNotes), previewNotes)
    } else {
      checker.check('junction creation is available on this host', false, 'mklink /J failed')
    }
  }

  // ------------------------------------------------- deep nesting ---
  {
    const root = join(base, 'deep-repo')
    let cursor = root
    for (let depth = 0; depth < 40; depth += 1) {
      cursor = join(cursor, `d${depth}`)
      await mkdir(cursor, { recursive: true })
      await writeFile(join(cursor, `f${depth}.js`), `export const v${depth} = ${depth}\n`, 'utf8')
    }
    const result = await indexAndWait(root)
    const project = result.settled?.project ?? {}
    const depth = reasons(project).find((reason) => reason === 'directory depth limit')
    checker.check('a 40-level tree finishes', result.settled?.run.phase === 'done', `${result.settled?.run.phase}`)
    checker.check('the depth limit is reported per folder', depth !== undefined, reasons(project).slice(0, 3).join(' | '))
    checker.check('the shallow files are still indexed', project.files >= 32, `files=${project.files}`)
  }

  // ----------------------------------------------------- file cap ---
  {
    const root = join(base, 'cap-repo')
    await mkdir(root, { recursive: true })
    for (let index = 0; index < 3000; index += 1) {
      await writeFile(join(root, `m${String(index).padStart(4, '0')}.js`), `export const n${index} = ${index}\n`, 'utf8')
    }
    const result = await indexAndWait(root, { maxFiles: 500 })
    const project = result.settled?.project ?? {}
    const warnings = Array.isArray(project.warnings) ? project.warnings : []
    const cap = warnings.find((note) => note.includes('stopped at the file cap'))
    checker.check('a capped run is done, not failed', result.settled?.run.phase === 'done', `${result.settled?.run.phase}`)
    checker.check('the cap is recorded on the project', project.truncated === true, `truncated=${project.truncated}`)
    checker.check('the cap warning names the count', cap !== undefined && cap.includes('500'), String(cap))
    checker.check('the cap warning names where it stopped', cap !== undefined && cap.includes('last file:'), String(cap))
    checker.check('the graph stops at the cap', project.files === 500, `files=${project.files}`)
    checker.check('the panel can read the warning back', warnings.length > 0, JSON.stringify(warnings))
  }

  // ------------------------------------------------ unreadable dir ---
  {
    const root = join(base, 'locked-repo')
    const locked = join(root, 'secret')
    await mkdir(locked, { recursive: true })
    await writeFile(join(root, 'open.js'), 'export const open = true\n', 'utf8')
    await writeFile(join(locked, 'hidden.js'), 'export const hidden = true\n', 'utf8')
    const user = process.env.USERNAME ?? ''
    let denied = false
    if (process.platform === 'win32' && user !== '') {
      try {
        await run('icacls', [locked, '/deny', `${user}:(OI)(CI)(RX)`])
        denied = true
      } catch {
        denied = false
      }
    }
    try {
      const result = await indexAndWait(root)
      const project = result.settled?.project ?? {}
      const unreadable = reasons(project).find((reason) => reason.startsWith('unreadable'))
      checker.check('an unreadable folder does not abort the run', result.settled?.run.phase === 'done', `${result.settled?.run.phase}`)
      checker.check('the readable file is still indexed', project.files >= 1, `files=${project.files}`)
      if (denied) {
        checker.check('the unreadable folder is reported per folder', unreadable !== undefined, reasons(project).join(' | '))
        checker.check('the warning counts the unreadable folder', (project.warnings ?? []).some((note) => note.includes('could not be read')), JSON.stringify(project.warnings))
      }
    } finally {
      if (denied) await run('icacls', [locked, '/remove:d', user]).catch(() => undefined)
    }
  }

  // --------------------------------------------- vanished mid-walk ---
  {
    const root = join(base, 'vanish-repo')
    await mkdir(root, { recursive: true })
    const names = []
    for (let index = 0; index < 40; index += 1) {
      const name = `v${String(index).padStart(2, '0')}.js`
      names.push(name)
      await writeFile(join(root, name), `export const v${index} = ${index}\n`, 'utf8')
    }
    // Delete files ahead of the cursor: the walker stats them after readdir,
    // which is exactly the race a real editor or build step creates.
    let seen = 0
    const walked = await host.internals.walkRepository({
      root,
      settings: { maxFiles: 1000, maxFileSizeKb: 512, excludes: [], includeHidden: false, indexTests: true },
      onFile() {
        seen += 1
        const next = names[seen + 2]
        if (next !== undefined) unlink(join(root, next)).catch(() => undefined)
      },
    })
    const vanished = walked.skipped.filter((entry) => entry.reason === 'vanished during the walk')
    checker.check('a file deleted mid-walk is reported as vanished', vanished.length > 0, `${vanished.length} vanished, ${walked.files.length} kept`)
    checker.check('a vanished file does not abort the walk', walked.files.length > 0, `files=${walked.files.length}`)
    checker.check('vanished entries are not called unreadable', walked.skipped.every((entry) => !entry.reason.startsWith('unreadable')), JSON.stringify(walked.skipped.slice(0, 2)))
  }

  // ------------------------------------------------ unicode paths ---
  {
    const root = join(base, 'My Repo 项目')
    await mkdir(join(root, 'src', 'ünïcode'), { recursive: true })
    await writeFile(join(root, 'src', 'ünïcode', 'with space.js'), 'export function spaced() {\n  return 1\n}\n', 'utf8')
    await writeFile(join(root, 'src', 'ünïcode', 'naïve.js'), 'export function naive() {\n  return 2\n}\n', 'utf8')
    const result = await indexAndWait(root)
    const project = result.settled?.project ?? {}
    checker.check('a unicode path with spaces indexes', result.settled?.run.phase === 'done' && project.files === 2, `${result.settled?.run.phase} files=${project.files}`)
    const search = await get(`/dsh-loom/projects/${encodeURIComponent(result.id)}/search?q=spaced`)
    const hits = Array.isArray(search.json?.results) ? search.json.results : []
    checker.check('a symbol in a unicode path is searchable', hits.some((hit) => hit.name === 'spaced'), JSON.stringify(hits.slice(0, 2)))
  }
} finally {
  await rm(base, { recursive: true, force: true }).catch(() => undefined)
  await rm(home, { recursive: true, force: true }).catch(() => undefined)
  fake.disposeAll()
}

if (checker.failures.length > 0) {
  for (const failure of checker.failures) console.error(`FAIL ${failure.label}: ${failure.detail}`)
  console.error(`battle: ${checker.passed} passed, ${checker.failures.length} failed`)
  process.exit(1)
}
console.log(`battle: ${checker.passed} checks passed`)
