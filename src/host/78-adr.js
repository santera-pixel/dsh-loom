// Loom host half — the architecture decision record for a project.
//
// An ADR is one JSON document per project with five conventional sections plus
// a history of edits. It is deliberately small: it belongs to the project store
// so a repo move keeps its decisions with it.

const ADR_FILE_NAME = 'adr.json'
const ADR_SECTIONS = ['title', 'status', 'context', 'decision', 'consequences', 'alternatives']
const ADR_MAX_HISTORY = 25
const ADR_MAX_LENGTH = 20000

/** An empty record with the canonical sections in order. */
function emptyAdr(projectId) {
  return {
    version: 1,
    projectId,
    sections: { title: '', status: 'proposed', context: '', decision: '', consequences: '', alternatives: '' },
    history: [],
    updatedAt: undefined,
  }
}

/** Clamp one section value to a string with a ceiling. */
function clampSection(value) {
  if (value === undefined || value === null) return ''
  return String(value).slice(0, ADR_MAX_LENGTH)
}

/** Normalise a record read from disk (or a fresh one) so callers see all keys. */
function normalizeAdr(raw, projectId) {
  const base = emptyAdr(projectId)
  if (raw === null || typeof raw !== 'object') return base
  const sections = raw.sections !== null && typeof raw.sections === 'object' ? raw.sections : {}
  for (const key of ADR_SECTIONS) base.sections[key] = clampSection(sections[key])
  base.updatedAt = typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined
  base.history = Array.isArray(raw.history) ? raw.history.slice(-ADR_MAX_HISTORY) : []
  return base
}

/** Path of a project's ADR file. */
function adrPath(store, projectId) {
  return join(store.projectDir(projectId), ADR_FILE_NAME)
}

/** Read the ADR for a project, or an empty one when none exists. */
async function readAdr(store, projectId) {
  try {
    const raw = JSON.parse(await readFile(adrPath(store, projectId), 'utf8'))
    return normalizeAdr(raw, projectId)
  } catch (error) {
    if (error && (error.code === 'ENOENT' || error.name === 'SyntaxError')) return emptyAdr(projectId)
    throw error
  }
}

/**
 * Write the ADR, recording what changed in the history.
 * @param {{ sections?: object, replace?: boolean, note?: string }} patch
 */
async function writeAdr(store, projectId, patch = {}) {
  const current = await readAdr(store, projectId)
  const next = normalizeAdr(current, projectId)
  const changed = []
  if (patch.replace === true && patch.sections !== null && typeof patch.sections === 'object') {
    for (const key of ADR_SECTIONS) {
      const value = clampSection(patch.sections[key] ?? '')
      if (value !== next.sections[key]) changed.push(key)
      next.sections[key] = value
    }
  } else if (patch.sections !== null && typeof patch.sections === 'object') {
    for (const [key, raw] of Object.entries(patch.sections)) {
      if (!ADR_SECTIONS.includes(key)) continue
      const value = clampSection(raw)
      if (value !== next.sections[key]) changed.push(key)
      next.sections[key] = value
    }
  }
  if (changed.length === 0) return { ...next, changed: [] }
  next.updatedAt = isoOf(nowMs())
  next.history = [...next.history, { at: next.updatedAt, sections: changed, note: clampSection(patch.note ?? '') }].slice(-ADR_MAX_HISTORY)
  await writeJsonAtomic(adrPath(store, projectId), next, { pretty: true })
  return { ...next, changed }
}

/** Replace the whole sections map (set_sections mode). */
async function setAdrSections(store, projectId, sections = {}, note = '') {
  return writeAdr(store, projectId, { sections, replace: true, note })
}
