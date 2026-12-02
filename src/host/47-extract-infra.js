// Loom host half -- infrastructure, CI, documentation and manifest extractors.
//
// A code graph that stops at source files cannot answer "what ships this
// service?" or "which workflow deploys it?". This module reads the declarative
// half of a repository with the same extractor contract as the language
// extractors: parse, describe nodes, describe relations, never touch identity.
//
// YAML has no dependency in this plugin, so the subset parser below covers the
// constructs infrastructure files actually use: mappings, sequences, multi-line
// strings, flow collections, comments, `---` documents and Go template noise
// (Helm). Anything outside the subset becomes a plain scalar, which is enough
// for node/props extraction and never throws on hostile input.

/* ------------------------------------------------------------------ YAML ---- */

/** Remove a trailing `#` comment, respecting quotes. */
function stripYamlComment(line) {
  let quote = ''
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]
    if (quote !== '') {
      if (char === '\\' && quote === '"') {
        index += 1
        continue
      }
      if (char === quote) quote = ''
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (char === '#' && (index === 0 || /\s/.test(line[index - 1]))) return line.slice(0, index)
  }
  return line
}

/** First `:` that acts as a mapping separator (followed by space or EOL). */
function yamlFindColon(text) {
  let quote = ''
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (quote !== '') {
      if (char === '\\' && quote === '"') {
        index += 1
        continue
      }
      if (char === quote) quote = ''
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (char === ':') {
      const next = text[index + 1]
      if (next === undefined || next === ' ' || next === '\t') return index
    }
  }
  return -1
}

/** Split a flow collection body on top-level commas. */
function yamlSplitFlow(text) {
  const parts = []
  let buffer = ''
  let depth = 0
  let quote = ''
  for (const char of text) {
    if (quote !== '') {
      buffer += char
      if (char === quote) quote = ''
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      buffer += char
      continue
    }
    if (char === '[' || char === '{' || char === '(') depth += 1
    else if (char === ']' || char === '}' || char === ')') depth -= 1
    if (char === ',' && depth === 0) {
      if (buffer.trim() !== '') parts.push(buffer.trim())
      buffer = ''
      continue
    }
    buffer += char
  }
  if (buffer.trim() !== '') parts.push(buffer.trim())
  return parts
}

/** Scalar decoder: quotes, flow arrays/maps, integers, floats, booleans. */
function yamlScalar(raw) {
  const text = String(raw).trim()
  if (text === '') return null
  if (text === '~' || /^null$/i.test(text)) return null
  if (text.startsWith('&') || text.startsWith('*')) return null
  if ((text.startsWith('"') && text.endsWith('"') && text.length >= 2) || (text.startsWith("'") && text.endsWith("'") && text.length >= 2)) {
    return text.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\')
  }
  if (text.startsWith('[') && text.endsWith(']')) {
    return yamlSplitFlow(text.slice(1, -1)).map((part) => yamlScalar(part))
  }
  if (text.startsWith('{') && text.endsWith('}')) {
    const map = {}
    for (const part of yamlSplitFlow(text.slice(1, -1))) {
      const colon = yamlFindColon(part)
      if (colon === -1) continue
      const key = String(yamlScalar(part.slice(0, colon)))
      map[key] = yamlScalar(part.slice(colon + 1))
    }
    return map
  }
  if (/^(true|yes|on)$/i.test(text)) return true
  if (/^(false|no|off)$/i.test(text)) return false
  if (/^-?\d+$/.test(text)) return Number(text)
  if (/^-?\d*\.\d+$/.test(text)) return Number(text)
  return text
}

/** Strip Go template actions (Helm) so the remaining document still parses. */
function stripYamlTemplates(text) {
  return String(text).replace(/\{\{-?[\s\S]*?-?\}\}/g, ' ')
}

/** Pre-process lines into `{indent, text, line}` entries; blanks dropped. */
function yamlEntries(rawLines) {
  const entries = []
  for (let index = 0; index < rawLines.length; index += 1) {
    const cleaned = stripYamlComment(rawLines[index]).replace(/\t/g, '  ')
    // Leading and trailing whitespace are measured by hand. `/\s+$/` on a line
    // of 4,000 spaces retries the match at every offset (O(n^2) per line, O(n^3)
    // per file): a 8 MB deeply indented document took 23 s in that regex alone.
    let start = 0
    while (start < cleaned.length && (cleaned[start] === ' ' || cleaned[start] === '\t')) start += 1
    let end = cleaned.length
    while (end > start && (cleaned[end - 1] === ' ' || cleaned[end - 1] === '\t')) end -= 1
    if (end === start) continue
    entries.push({ indent: start, text: cleaned.slice(start, end), line: index + 1 })
  }
  return entries
}

/** Attach a non-enumerable source line to a mapping. */
function yamlAttachLine(value, line) {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    Object.defineProperty(value, '__line', { value: line, enumerable: false, configurable: true })
  }
  return value
}

/** Parse one mapping block at `indent` starting at `start`. */
function yamlParseMapping(entries, start, indent) {
  const map = {}
  let index = start
  const line = entries[start].line
  while (index < entries.length) {
    const entry = entries[index]
    if (entry.indent !== indent || /^-(\s|$)/.test(entry.text)) break
    const colon = yamlFindColon(entry.text)
    if (colon === -1) break
    const key = String(yamlScalar(entry.text.slice(0, colon)))
    const rest = entry.text.slice(colon + 1).trim()
    index += 1
    if (rest === '') {
      if (index < entries.length && entries[index].indent > indent) {
        const nested = yamlParseBlock(entries, index)
        map[key] = nested.value
        index = nested.next
      } else if (index < entries.length && entries[index].indent === indent && /^-(\s|$)/.test(entries[index].text)) {
        const nested = yamlParseSequence(entries, index, indent)
        map[key] = nested.value
        index = nested.next
      } else {
        map[key] = null
      }
      continue
    }
    if (/^[|>][+-]?$/.test(rest)) {
      const block = []
      while (index < entries.length && entries[index].indent > indent) {
        block.push(entries[index].text)
        index += 1
      }
      map[key] = block.join(rest.startsWith('>') ? ' ' : '\n')
      continue
    }
    map[key] = yamlScalar(rest)
  }
  return { value: yamlAttachLine(map, line), next: index }
}

/** Parse one sequence block at `indent` starting at `start`. */
function yamlParseSequence(entries, start, indent) {
  const list = []
  let index = start
  while (index < entries.length) {
    const entry = entries[index]
    if (entry.indent !== indent || !/^-(\s|$)/.test(entry.text)) break
    const rest = entry.text.slice(1).trim()
    if (rest === '') {
      index += 1
      if (index < entries.length && entries[index].indent > indent) {
        const nested = yamlParseBlock(entries, index)
        list.push(nested.value)
        index = nested.next
      } else {
        list.push(null)
      }
      continue
    }
    // `- key: value` opens a mapping item; deeper lines belong to it.
    if (!rest.startsWith('{') && !rest.startsWith('[') && yamlFindColon(rest) !== -1) {
      const chunk = [{ indent: indent + 2, text: rest, line: entry.line }]
      let next = index + 1
      while (next < entries.length && entries[next].indent > indent) {
        chunk.push(entries[next])
        next += 1
      }
      const nested = yamlParseBlock(chunk, 0)
      list.push(yamlAttachLine(nested.value, entry.line))
      index = next
      continue
    }
    list.push(yamlScalar(rest))
    index += 1
  }
  return { value: list, next: index }
}

/** Parse a block by inspecting its first entry. */
function yamlParseBlock(entries, start) {
  const first = entries[start]
  if (first === undefined) return { value: null, next: start }
  if (/^-(\s|$)/.test(first.text)) return yamlParseSequence(entries, start, first.indent)
  return yamlParseMapping(entries, start, first.indent)
}

/**
 * Parse a YAML document stream.
 * @returns {{ documents: unknown[] }}
 */
function parseYamlDocuments(text) {
  const source = stripYamlTemplates(text).replace(/\r\n?/g, '\n')
  const documents = []
  let raw = []
  const flush = () => {
    const entries = yamlEntries(raw)
    raw = []
    if (entries.length === 0) return
    const parsed = yamlParseBlock(entries, 0)
    if (parsed.value !== null && parsed.value !== undefined) documents.push(parsed.value)
  }
  for (const line of source.split('\n')) {
    const trimmed = stripYamlComment(line).trim()
    if (/^(---|\.\.\.)(\s|$)/.test(trimmed)) {
      flush()
      continue
    }
    if (/^%YAML/.test(trimmed)) continue
    raw.push(line)
  }
  flush()
  return { documents }
}

/* ------------------------------------------------------------- helpers ---- */

/** 1-based line number of a character offset. */
function infraLineOf(text, offset) {
  let line = 1
  for (let index = 0; index < offset && index < text.length; index += 1) {
    if (text[index] === '\n') line += 1
  }
  return line
}

/**
 * Line lookup for one document.
 *
 * `infraLineOf` walks from offset 0 on every call, which is fine for a handful
 * of nodes and quadratic for a generated Dockerfile with 50k instructions. The
 * index is built once per document and answers in log(lines).
 */
function infraLineIndex(text) {
  const starts = [0]
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '\n') starts.push(index + 1)
  }
  const lineOf = (offset) => {
    const target = Math.max(0, Math.min(Number(offset) || 0, text.length))
    let low = 0
    let high = starts.length - 1
    while (low < high) {
      const middle = (low + high + 1) >> 1
      if (starts[middle] <= target) low = middle
      else high = middle - 1
    }
    return low + 1
  }
  lineOf.starts = starts
  return lineOf
}

/** Line of the first occurrence of `needle`. */
function infraLineOfNeedle(text, needle) {
  const index = text.indexOf(needle)
  return index === -1 ? 0 : infraLineOf(text, index)
}

/** An empty extractor draft. */
function infraDraft() {
  return { symbols: [], imports: [], calls: [], relations: [] }
}

/** A Set used to keep relation output deterministic and duplicate-free. */
function infraSeen(draft) {
  if (draft.__seen === undefined) Object.defineProperty(draft, '__seen', { value: new Set(), enumerable: false })
  return draft.__seen
}

/** Declare one node-bearing symbol unless it already exists. */
function infraEnsure(draft, name, kind, line, props) {
  const clean = String(name ?? '').trim()
  if (clean === '') return ''
  // A linear scan per insert is O(symbols^2): a generated Dockerfile declares
  // tens of thousands of nodes and the scan alone took seconds. The index is
  // kept on the draft, next to the relation Set, so it travels with the draft.
  let index = draft.__ensure
  if (index === undefined) {
    index = new Map()
    Object.defineProperty(draft, '__ensure', { value: index, enumerable: false })
    for (const symbol of draft.symbols) index.set(`${symbol.kind}\u0000${symbol.name}`, symbol)
  }
  const key = `${kind}\u0000${clean}`
  if (index.has(key)) return clean
  const symbol = {
    name: clean,
    kind,
    line: Number(line) || 0,
    endLine: Number(line) || 0,
    scope: [],
    signature: '',
    exported: false,
    props: { ...(props ?? {}) },
  }
  index.set(key, symbol)
  draft.symbols.push(symbol)
  return clean
}

/** Does this draft already declare (name, kind)? O(1) after the first call. */
function infraHas(draft, name, kind) {
  const clean = String(name ?? '').trim()
  if (clean === '') return false
  if (draft.__ensure === undefined) {
    // Build the index without inserting: reuse infraEnsure's bookkeeping.
    const index = new Map()
    Object.defineProperty(draft, '__ensure', { value: index, enumerable: false })
    for (const symbol of draft.symbols) index.set(`${symbol.kind}\u0000${symbol.name}`, symbol)
  }
  return draft.__ensure.has(`${kind}\u0000${clean}`)
}

/** Add one relation, de-duplicated by (from, type, target). */
function infraRel(draft, from, type, target, line) {
  const source = String(from ?? '')
  const destination = String(target ?? '')
  if (source === '' || destination === '' || source === destination) return
  const seen = infraSeen(draft)
  const key = `${source}|${type}|${destination}`
  if (seen.has(key)) return
  seen.add(key)
  draft.relations.push({ type, target: destination, from: source, line: Number(line) || 0 })
}

/** Trim a command for storage in props. */
function infraCommand(value, limit = 140) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit)
}

/** Split `requests>=2,<4` style specs into a package name. */
function infraPackageName(spec) {
  const text = String(spec ?? '').trim().replace(/^["']|["']$/g, '')
  if (text === '') return ''
  const cut = text.search(/[\s<>=!~;[\](]/)
  return (cut === -1 ? text : text.slice(0, cut)).trim()
}

/* ------------------------------------------------------------ Dockerfile --- */

/** Join `\`-continued Dockerfile lines into logical instructions. */
function dockerInstructions(lines) {
  const out = []
  let buffer = ''
  let start = 0
  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index].replace(/\s+$/, '')
    const trimmed = raw.trim()
    if (buffer === '' && (trimmed === '' || trimmed.startsWith('#'))) continue
    if (buffer === '') start = index + 1
    if (trimmed.endsWith('\\')) {
      buffer += `${trimmed.slice(0, -1)} `
      continue
    }
    buffer += trimmed
    out.push({ text: buffer.trim(), line: start })
    buffer = ''
  }
  if (buffer.trim() !== '') out.push({ text: buffer.trim(), line: start })
  return out
}

/** Dockerfile -> stage/id nodes plus the edges that connect them. */
function extractDockerfile(text, file) {
  const draft = infraDraft()
  const instructions = dockerInstructions(text.split(/\r?\n/))
  let stageName = 'stage-0'
  let stageProcess = ''
  let stageIndex = 0
  for (const instruction of instructions) {
    const upper = instruction.text.toUpperCase()
    const from = /^FROM\s+(?:--platform=\S+\s+)?(\S+)(?:\s+AS\s+(\S+))?/i.exec(instruction.text)
    if (from !== null) {
      stageIndex += 1
      stageName = from[2] !== undefined ? from[2] : `stage-${stageIndex}`
      const image = from[1]
      const base = image.includes(':') ? image.slice(0, image.indexOf(':')) : image
      const tag = image.includes(':') ? image.slice(image.indexOf(':') + 1) : 'latest'
      infraEnsure(draft, image, 'Image', instruction.line, { kind: 'docker-image', image: base, tag, stage: stageName })
      stageProcess = infraEnsure(draft, `stage/${stageName}`, 'Process', instruction.line, { kind: 'docker-stage', image })
      infraRel(draft, stageProcess, 'DEPLOYS', image, instruction.line)
      continue
    }
    if (/^ENV\s+/i.test(instruction.text)) {
      const rest = instruction.text.replace(/^ENV\s+/i, '')
      const pairs = []
      if (rest.includes('=')) {
        for (const part of rest.split(/\s+/)) {
          const equals = part.indexOf('=')
          if (equals > 0) pairs.push([part.slice(0, equals), part.slice(equals + 1)])
        }
      } else {
        const space = rest.indexOf(' ')
        if (space > 0) pairs.push([rest.slice(0, space), rest.slice(space + 1)])
      }
      for (const [key, value] of pairs) {
        const name = infraEnsure(draft, `env/${key}`, 'EnvVar', instruction.line, { kind: 'docker-env', key, value: value.replace(/^["']|["']$/g, '') })
        infraRel(draft, stageProcess, 'CONFIGURES', name, instruction.line)
      }
      continue
    }
    if (/^ARG\s+/i.test(instruction.text)) {
      const name = instruction.text.replace(/^ARG\s+/i, '').split(/[=\s]/)[0]
      infraEnsure(draft, `arg/${name}`, 'Variable', instruction.line, { kind: 'docker-arg' })
      continue
    }
    const expose = /^EXPOSE\s+(.+)$/i.exec(instruction.text)
    if (expose !== null) {
      for (const port of expose[1].split(/\s+/)) {
        const name = infraEnsure(draft, `port/${port}`, 'Resource', instruction.line, { kind: 'port', port: port.split('/')[0] })
        infraRel(draft, stageProcess, 'CONNECTS_TO', name, instruction.line)
      }
      continue
    }
    const command = /^(CMD|ENTRYPOINT)\s+(.+)$/i.exec(instruction.text)
    if (command !== null) {
      const name = infraEnsure(draft, `command/${stageName}`, 'Process', instruction.line, { kind: 'docker-command', command: infraCommand(command[2]) })
      infraRel(draft, stageProcess, 'SPAWNS', name, instruction.line)
      continue
    }
    const copyFrom = /^COPY\s+--from=(\S+)/i.exec(instruction.text)
    if (copyFrom !== null) {
      const source = copyFrom[1].startsWith('$') ? '' : `stage/${copyFrom[1]}`
      if (source !== '') infraRel(draft, stageProcess, 'DEPENDS_ON', source, instruction.line)
      continue
    }
    if (upper.startsWith('WORKDIR ')) {
      const name = infraEnsure(draft, `dir/${instruction.text.slice(8).trim()}`, 'Resource', instruction.line, { kind: 'workdir' })
      infraRel(draft, stageProcess, 'CONFIGURES', name, instruction.line)
    }
  }
  return draft
}

/* --------------------------------------------------------------- Compose --- */

/** compose.yaml / docker-compose.yml -> service, image, port, env nodes. */
function extractComposeDocuments(documents, file) {
  const draft = infraDraft()
  const doc = documents.find((entry) => entry !== null && typeof entry === 'object' && entry.services !== undefined && typeof entry.services === 'object')
  const services = doc !== undefined ? doc.services : (documents[0] !== null && typeof documents[0] === 'object' && documents[0].services === undefined ? documents[0] : undefined)
  if (services === undefined || services === null || typeof services !== 'object') return draft
  for (const [name, raw] of Object.entries(services)) {
    if (raw === null || typeof raw !== 'object') continue
    const line = typeof raw.__line === 'number' ? raw.__line : 0
    const process = infraEnsure(draft, `service/${name}`, 'Process', line, { kind: 'compose-service', service: name, image: typeof raw.image === 'string' ? raw.image : '' })
    if (typeof raw.image === 'string' && raw.image !== '') {
      infraEnsure(draft, raw.image, 'Image', line, { kind: 'compose-image', image: raw.image })
      infraRel(draft, process, 'DEPLOYS', raw.image, line)
    }
    if (raw.build !== undefined && raw.build !== null) {
      const context = typeof raw.build === 'string' ? raw.build : (typeof raw.build.context === 'string' ? raw.build.context : '.')
      const buildNode = infraEnsure(draft, `build/${context}`, 'Resource', line, { kind: 'build-context', context })
      infraRel(draft, process, 'INFRA_MAPS', buildNode, line)
    }
    const ports = Array.isArray(raw.ports) ? raw.ports : []
    for (const entry of ports) {
      let published = ''
      let target = ''
      if (typeof entry === 'string' || typeof entry === 'number') {
        const parts = String(entry).split('/')[0].split(':')
        if (parts.length >= 2) {
          published = parts[parts.length - 2]
          target = parts[parts.length - 1]
        } else {
          target = parts[0]
        }
      } else if (entry !== null && typeof entry === 'object') {
        published = String(entry.published ?? '')
        target = String(entry.target ?? '')
      }
      const portName = target || published
      if (portName === '') continue
      const node = infraEnsure(draft, `port/${portName}`, 'Resource', line, { kind: 'port', port: portName, published })
      infraRel(draft, process, 'CONNECTS_TO', node, line)
    }
    const environment = raw.environment
    const envPairs = []
    if (Array.isArray(environment)) {
      for (const entry of environment) {
        if (typeof entry !== 'string') continue
        const equals = entry.indexOf('=')
        envPairs.push(equals === -1 ? [entry, ''] : [entry.slice(0, equals), entry.slice(equals + 1)])
      }
    } else if (environment !== null && typeof environment === 'object') {
      for (const [key, value] of Object.entries(environment)) envPairs.push([key, String(value ?? '')])
    }
    for (const [key, value] of envPairs) {
      const node = infraEnsure(draft, `env/${key}`, 'EnvVar', line, { kind: 'compose-env', key, value })
      infraRel(draft, process, 'CONFIGURES', node, line)
    }
    const depends = raw.depends_on
    const dependencyNames = Array.isArray(depends) ? depends : (depends !== null && typeof depends === 'object' ? Object.keys(depends) : [])
    for (const dependency of dependencyNames) {
      if (typeof dependency !== 'string') continue
      infraEnsure(draft, `service/${dependency}`, 'Process', line, { kind: 'compose-service', service: dependency })
      infraRel(draft, process, 'DEPENDS_ON', `service/${dependency}`, line)
    }
    const volumes = Array.isArray(raw.volumes) ? raw.volumes : []
    for (const volume of volumes) {
      if (typeof volume !== 'string') continue
      const source = volume.split(':')[0]
      if (source === '') continue
      const node = infraEnsure(draft, `volume/${source}`, 'Resource', line, { kind: 'compose-volume', source })
      infraRel(draft, process, 'INFRA_MAPS', node, line)
    }
  }
  return draft
}

function extractCompose(text, file) {
  return extractComposeDocuments(parseYamlDocuments(text).documents, file)
}

/* ------------------------------------------------------------------- k8s --- */

const K8S_WORKLOAD_KINDS = new Set(['Deployment', 'StatefulSet', 'DaemonSet', 'ReplicaSet', 'ReplicationController', 'Job', 'CronJob', 'Pod'])

/** The pod spec inside a workload document, when it has one. */
function k8sPodSpec(doc) {
  if (doc === null || typeof doc !== 'object') return undefined
  const spec = doc.spec
  if (spec === null || typeof spec !== 'object') return undefined
  if (doc.kind === 'Pod') return spec
  if (doc.kind === 'CronJob') return spec.jobTemplate?.spec?.template?.spec
  return spec.template?.spec
}

/** Names referenced by configMap/secret fields inside one container. */
function k8sConfigReferences(container) {
  const references = []
  for (const entry of Array.isArray(container.env) ? container.env : []) {
    const ref = entry?.valueFrom
    if (ref?.configMapKeyRef?.name) references.push(['ConfigMap', ref.configMapKeyRef.name])
    if (ref?.secretKeyRef?.name) references.push(['Secret', ref.secretKeyRef.name])
  }
  for (const entry of Array.isArray(container.envFrom) ? container.envFrom : []) {
    if (entry?.configMapRef?.name) references.push(['ConfigMap', entry.configMapRef.name])
    if (entry?.secretRef?.name) references.push(['Secret', entry.secretRef.name])
  }
  return references
}

/** Volumes are mounted by the pod, not by a single container. */
function k8sVolumeReferences(podSpec) {
  const references = []
  for (const volume of Array.isArray(podSpec?.volumes) ? podSpec.volumes : []) {
    if (volume?.configMap?.name) references.push(['ConfigMap', volume.configMap.name])
    if (volume?.secret?.secretName) references.push(['Secret', volume.secret.secretName])
  }
  return references
}

/** Kubernetes / Helm-template manifests -> workloads, services, resources. */
function extractKubernetes(documents, file) {
  const draft = infraDraft()
  const workloads = []
  for (const doc of documents) {
    if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) continue
    const kind = typeof doc.kind === 'string' ? doc.kind : ''
    const meta = doc.metadata !== null && typeof doc.metadata === 'object' ? doc.metadata : {}
    const name = typeof meta.name === 'string' ? meta.name : ''
    if (kind === '' || name === '') continue
    const line = typeof doc.__line === 'number' ? doc.__line : 0
    const namespace = typeof meta.namespace === 'string' ? meta.namespace : 'default'
    const labels = meta.labels !== null && typeof meta.labels === 'object' ? meta.labels : {}
    const nodeName = `${kind}/${name}`
    if (K8S_WORKLOAD_KINDS.has(kind)) {
      const replicas = doc.spec?.replicas
      const process = infraEnsure(draft, nodeName, 'Process', line, {
        kind,
        apiVersion: typeof doc.apiVersion === 'string' ? doc.apiVersion : '',
        namespace,
        replicas: typeof replicas === 'number' ? replicas : 0,
      })
      const podSpec = k8sPodSpec(doc)
      const podLabels = doc.spec?.template?.metadata?.labels ?? meta.labels ?? {}
      workloads.push({ nodeName, namespace, selector: podLabels, line })
      const containers = [...(Array.isArray(podSpec?.initContainers) ? podSpec.initContainers : []), ...(Array.isArray(podSpec?.containers) ? podSpec.containers : [])]
      for (const container of containers) {
        if (container === null || typeof container !== 'object') continue
        if (typeof container.image === 'string' && container.image !== '') {
          const image = infraEnsure(draft, container.image, 'Image', line, { kind: 'container-image', container: String(container.name ?? '') })
          infraRel(draft, process, 'DEPLOYS', image, line)
        }
        for (const [refKind, refName] of k8sConfigReferences(container)) {
          const target = infraEnsure(draft, `${refKind}/${refName}`, 'Resource', line, { kind: refKind, declared: false })
          infraRel(draft, process, 'CONFIGURES', target, line)
        }
        for (const env of Array.isArray(container.env) ? container.env : []) {
          if (typeof env?.name === 'string' && env.name !== '') {
            const envNode = infraEnsure(draft, `env/${env.name}`, 'EnvVar', line, { kind: 'k8s-env', key: env.name, value: typeof env.value === 'string' ? env.value : '' })
            infraRel(draft, process, 'CONFIGURES', envNode, line)
          }
        }
      }
      for (const [refKind, refName] of k8sVolumeReferences(podSpec)) {
        const target = infraEnsure(draft, `${refKind}/${refName}`, 'Resource', line, { kind: refKind, declared: false })
        infraRel(draft, process, 'CONFIGURES', target, line)
      }
      continue
    }
    if (kind === 'Service') {
      const selector = doc.spec?.selector
      const service = infraEnsure(draft, nodeName, 'Route', line, {
        kind: 'Service',
        serviceType: typeof doc.spec?.type === 'string' ? doc.spec.type : 'ClusterIP',
        namespace,
        selector: selector !== null && typeof selector === 'object' ? Object.entries(selector).map(([key, value]) => `${key}=${value}`).join(',') : '',
      })
      if (selector !== null && typeof selector === 'object') {
        const wanted = Object.entries(selector)
        for (const workload of workloads) {
          if (workload.namespace !== namespace) continue
          const matched = wanted.length > 0 && wanted.every(([key, value]) => workload.selector?.[key] === value)
          if (matched) infraRel(draft, service, 'HANDLES', workload.nodeName, line)
        }
      }
      continue
    }
    if (kind === 'Ingress') {
      const ingress = infraEnsure(draft, nodeName, 'Route', line, {
        kind: 'Ingress',
        namespace,
        hosts: (Array.isArray(doc.spec?.rules) ? doc.spec.rules : []).map((rule) => String(rule?.host ?? '')).filter(Boolean).join(','),
      })
      const backends = []
      const defaultBackend = doc.spec?.defaultBackend?.service?.name ?? doc.spec?.backend?.serviceName
      if (typeof defaultBackend === 'string') backends.push(defaultBackend)
      for (const rule of Array.isArray(doc.spec?.rules) ? doc.spec.rules : []) {
        for (const path of Array.isArray(rule?.http?.paths) ? rule.http.paths : []) {
          const name = path?.backend?.service?.name ?? path?.backend?.serviceName
          if (typeof name === 'string') backends.push(name)
        }
      }
      for (const backend of backends) {
        const service = infraEnsure(draft, `Service/${backend}`, 'Route', line, { kind: 'Service', declared: false })
        infraRel(draft, ingress, 'HANDLES', service, line)
      }
      continue
    }
    infraEnsure(draft, nodeName, 'Resource', line, { kind, namespace })
  }
  return draft
}

/* ------------------------------------------------------- Kustomize/Helm ---- */

/** kustomization.yaml -> one Resource plus the paths it composes. */
function extractKustomize(text, file) {
  const draft = infraDraft()
  const { documents } = parseYamlDocuments(text)
  const doc = documents[0]
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) return draft
  const line = typeof doc.__line === 'number' ? doc.__line : 1
  const name = infraEnsure(draft, `kustomization/${file.slice(file.lastIndexOf('/') + 1)}`, 'Resource', line, { kind: 'Kustomization' })
  for (const field of ['resources', 'bases', 'components']) {
    for (const entry of Array.isArray(doc[field]) ? doc[field] : []) {
      if (typeof entry !== 'string') continue
      const target = infraEnsure(draft, `resource/${entry}`, 'Resource', line, { kind: 'kustomize-resource' })
      infraRel(draft, name, 'INFRA_MAPS', target, line)
    }
  }
  return draft
}

/** Chart.yaml -> Chart node; Helm templates are parsed as Kubernetes. */
function extractHelmChart(text, file) {
  const draft = infraDraft()
  const { documents } = parseYamlDocuments(text)
  const doc = documents[0]
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) return draft
  const name = typeof doc.name === 'string' ? doc.name : file.slice(file.lastIndexOf('/') + 1)
  const line = typeof doc.__line === 'number' ? doc.__line : 1
  infraEnsure(draft, `chart/${name}`, 'Chart', line, {
    kind: 'Helm chart',
    version: String(doc.version ?? ''),
    appVersion: String(doc.appVersion ?? ''),
    apiVersion: String(doc.apiVersion ?? ''),
  })
  return draft
}

/** Any other YAML file: Kubernetes, Ansible or compose, otherwise inert. */
function extractYamlDocument(text, file) {
  const { documents } = parseYamlDocuments(text)
  if (documents.length === 0) return infraDraft()
  const k8s = documents.some((doc) => doc !== null && typeof doc === 'object' && !Array.isArray(doc) && typeof doc.kind === 'string' && typeof doc.apiVersion === 'string')
  if (k8s) return extractKubernetes(documents, file)
  const ansible = documents.some((doc) => Array.isArray(doc) && doc.some((play) => play !== null && typeof play === 'object' && play.hosts !== undefined))
  if (ansible) return extractAnsible(documents, file)
  const compose = documents.some((doc) => doc !== null && typeof doc === 'object' && !Array.isArray(doc) && doc.services !== undefined && typeof doc.services === 'object')
  if (compose) return extractComposeDocuments(documents, file)
  return infraDraft()
}

/* ------------------------------------------------------------- Terraform --- */

/** Index of the `}` that closes the `{` at `open`, or EOF. */
function infraMatchBrace(text, open) {
  let depth = 0
  let quote = ''
  for (let index = open; index < text.length; index += 1) {
    const char = text[index]
    if (quote !== '') {
      if (char === '\\') {
        index += 1
        continue
      }
      if (char === quote) quote = ''
      continue
    }
    if (char === '"') {
      quote = char
      continue
    }
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) return index
    }
  }
  return text.length - 1
}

/** Top-level HCL blocks with labels and body. */
function terraformBlocks(text) {
  const blocks = []
  const lineOf = infraLineIndex(text)
  const pattern = /^[ \t]*(resource|data|module|provider|variable|output|terraform|locals)\b([^\n{]*)\{/gm
  let match
  while ((match = pattern.exec(text)) !== null) {
    const open = match.index + match[0].length - 1
    const end = infraMatchBrace(text, open)
    blocks.push({
      kind: match[1],
      labels: [...match[2].matchAll(/"([^"]*)"/g)].map((entry) => entry[1]),
      body: text.slice(open + 1, end),
      line: lineOf(match.index),
    })
    pattern.lastIndex = end + 1
  }
  return blocks
}

/** Terraform / Terragrunt / HCL -> Resource nodes with a provider label. */
function extractTerraform(text, file) {
  const draft = infraDraft()
  const blocks = terraformBlocks(text)
  const declared = new Map()
  for (const block of blocks) {
    let name = ''
    let kind = 'resource'
    if (block.kind === 'resource' && block.labels.length >= 2) name = `${block.labels[0]}.${block.labels[1]}`
    else if (block.kind === 'data' && block.labels.length >= 2) name = `data.${block.labels[0]}.${block.labels[1]}`
    else if (block.kind === 'module' && block.labels.length >= 1) name = `module.${block.labels[0]}`
    else continue
    kind = block.kind
    const type = block.labels[0] ?? ''
    const provider = kind === 'module' ? 'module' : type.split('_')[0]
    infraEnsure(draft, name, 'Resource', block.line, { kind: `terraform-${kind}`, provider, type, shortName: block.labels[1] ?? '' })
    declared.set(name, block)
  }
  for (const [name, block] of declared) {
    const explicit = /depends_on\s*=\s*\[([^\]]*)\]/.exec(block.body)
    if (explicit !== null) {
      for (const entry of explicit[1].split(',')) {
        const target = entry.trim().replace(/^"|"$/g, '')
        if (declared.has(target)) infraRel(draft, name, 'DEPENDS_ON', target, block.line)
      }
    }
    for (const match of block.body.matchAll(/\b((?:data\.)?[a-z][\w-]*\.[a-z][\w-]*)\b/g)) {
      const target = match[1]
      if (target === name || !declared.has(target)) continue
      infraRel(draft, name, 'DEPENDS_ON', target, block.line)
    }
  }
  return draft
}

/* --------------------------------------------------------------- Makefile -- */

/** Makefile -> one Process per target, with its commands and prerequisites. */
function extractMakefile(text, file) {
  const draft = infraDraft()
  const lines = text.split(/\r?\n/)
  const targets = []
  let current
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (/^\t/.test(line)) {
      if (current !== undefined) current.commands.push(infraCommand(line.trim()))
      continue
    }
    if (line.trim() === '' || /^\s*#/.test(line)) continue
    const rule = /^([^\s:#=][^:#=]*?)\s*:(?!=)/.exec(line)
    if (rule === null) continue
    const prerequisites = line.slice(rule[0].length).split(/\s+/).filter(Boolean)
    for (const raw of rule[1].split(/\s+/)) {
      const name = raw.trim()
      if (name === '' || name.startsWith('.') || /[$%]/.test(name)) continue
      const node = infraEnsure(draft, `make/${name}`, 'Process', index + 1, { kind: 'make-target', target: name, dependencies: prerequisites.slice(0, 20) })
      current = { name: node, commands: [] }
      targets.push(current)
      break
    }
  }
  for (const target of targets) {
    const node = draft.symbols.find((symbol) => symbol.name === target.name)
    if (node !== undefined && target.commands.length > 0) node.props.commands = target.commands.slice(0, 12)
  }
  for (const target of targets) {
    const node = draft.symbols.find((symbol) => symbol.name === target.name)
    for (const prerequisite of node?.props?.dependencies ?? []) {
      if (prerequisite.includes('/') || /\.[a-z0-9]+$/i.test(prerequisite)) continue
      if (infraHas(draft, `make/${prerequisite}`, 'Process')) {
        infraRel(draft, target.name, 'DEPENDS_ON', `make/${prerequisite}`, node.line)
      }
    }
    for (const command of target.commands) {
      const recursive = /(?:\$\(MAKE\)|\bmake)\s+([A-Za-z0-9_.-]+)/.exec(command)
      if (recursive !== null && infraHas(draft, `make/${recursive[1]}`, 'Process')) {
        infraRel(draft, target.name, 'DEPENDS_ON', `make/${recursive[1]}`, node.line)
      }
    }
  }
  return draft
}

/* ----------------------------------------------------------- CI workflows -- */

const GITLAB_RESERVED = new Set(['stages', 'variables', 'image', 'services', 'default', 'include', 'before_script', 'after_script', 'cache', 'workflow', 'pages'])

/** GitHub Actions / GitLab CI -> one Process per job, plus workflow needs. */
function extractCi(text, file) {
  const draft = infraDraft()
  const { documents } = parseYamlDocuments(text)
  const doc = documents[0]
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) return draft
  const github = /(^|\/)\.github\/workflows\//i.test(file)
  if (github) {
    const jobs = doc.jobs !== null && typeof doc.jobs === 'object' ? doc.jobs : {}
    for (const [id, job] of Object.entries(jobs)) {
      if (job === null || typeof job !== 'object') continue
      const line = typeof job.__line === 'number' ? job.__line : 0
      const process = infraEnsure(draft, `job/${id}`, 'Process', line, {
        kind: 'ci-job',
        workflow: file,
        name: String(job.name ?? id),
        runsOn: Array.isArray(job['runs-on']) ? job['runs-on'].join(',') : String(job['runs-on'] ?? ''),
      })
      const needs = Array.isArray(job.needs) ? job.needs : (typeof job.needs === 'string' ? [job.needs] : [])
      for (const dependency of needs) {
        infraEnsure(draft, `job/${dependency}`, 'Process', line, { kind: 'ci-job', workflow: file })
        infraRel(draft, process, 'DEPENDS_ON', `job/${dependency}`, line)
      }
      for (const step of Array.isArray(job.steps) ? job.steps : []) {
        if (typeof step?.uses !== 'string' || step.uses === '') continue
        const action = infraEnsure(draft, `action/${step.uses}`, 'Resource', line, { kind: 'github-action', uses: step.uses })
        infraRel(draft, process, 'CONFIGURES', action, line)
      }
    }
    return draft
  }
  for (const [id, job] of Object.entries(doc)) {
    if (GITLAB_RESERVED.has(id) || job === null || typeof job !== 'object' || Array.isArray(job)) continue
    if (job.script === undefined && job.stage === undefined && job.extends === undefined) continue
    const line = typeof job.__line === 'number' ? job.__line : 0
    const process = infraEnsure(draft, `job/${id}`, 'Process', line, { kind: 'ci-job', workflow: file, name: id, stage: String(job.stage ?? '') })
    const needs = [...(Array.isArray(job.needs) ? job.needs : []), ...(Array.isArray(job.dependencies) ? job.dependencies : [])]
    for (const dependency of needs) {
      const name = typeof dependency === 'string' ? dependency : String(dependency?.job ?? '')
      if (name === '') continue
      infraEnsure(draft, `job/${name}`, 'Process', line, { kind: 'ci-job', workflow: file })
      infraRel(draft, process, 'DEPENDS_ON', `job/${name}`, line)
    }
  }
  return draft
}

/* ---------------------------------------------------------------- Ansible -- */

/** Ansible playbooks -> play and task Processes, roles as Resources. */
function extractAnsible(documents, file) {
  const draft = infraDraft()
  for (const doc of documents) {
    if (!Array.isArray(doc)) continue
    doc.forEach((play, index) => {
      if (play === null || typeof play !== 'object') return
      if (play.hosts === undefined && play.import_playbook === undefined) return
      const line = typeof play.__line === 'number' ? play.__line : 0
      const hosts = Array.isArray(play.hosts) ? play.hosts.join(',') : String(play.hosts ?? `play-${index + 1}`)
      const playName = infraEnsure(draft, `play/${hosts}`, 'Process', line, { kind: 'ansible-play', hosts, become: play.become === true })
      for (const role of Array.isArray(play.roles) ? play.roles : []) {
        const name = typeof role === 'string' ? role : String(role?.role ?? '')
        if (name === '') continue
        const node = infraEnsure(draft, `role/${name}`, 'Resource', line, { kind: 'ansible-role', role: name })
        infraRel(draft, playName, 'CONFIGURES', node, line)
      }
      for (const field of ['pre_tasks', 'tasks', 'post_tasks']) {
        for (const task of Array.isArray(play[field]) ? play[field] : []) {
          if (task === null || typeof task !== 'object') continue
          const title = typeof task.name === 'string' && task.name !== '' ? task.name : `${field}-${index + 1}`
          const taskLine = typeof task.__line === 'number' ? task.__line : line
          const moduleName = Object.keys(task).find((key) => !['name', 'when', 'tags', 'register', 'become', 'become_user', 'notify', 'loop', 'with_items', 'changed_when', 'failed_when', 'args', 'environment', 'delegate_to', 'ignore_errors', 'vars'].includes(key)) ?? ''
          const node = infraEnsure(draft, `task/${title}`, 'Process', taskLine, { kind: 'ansible-task', module: moduleName, play: hosts })
          infraRel(draft, playName, 'SPAWNS', node, line)
        }
      }
    })
  }
  return draft
}

/* -------------------------------------------------------------- Manifests -- */

/** JSON with comments and trailing commas (tsconfig style). */
function parseLooseJson(text) {
  const stripped = String(text)
    .replace(/^\uFEFF/, '')
    .replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*/g, (match, string) => (string === undefined ? '' : string))
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/,\s*([}\]])/g, '$1')
  return JSON.parse(stripped)
}

/** Declare one declared dependency of a manifest. */
function manifestPackage(draft, name, version, extra) {
  const clean = infraPackageName(name)
  if (clean === '') return
  if (!Array.isArray(draft.manifestPackages)) draft.manifestPackages = []
  if (draft.manifestPackages.some((entry) => entry.name === clean)) return
  draft.manifestPackages.push({ name: clean, version: String(version ?? ''), ...(extra ?? {}) })
}

/** package.json -> declared packages plus the manifest identity. */
function extractPackageJson(text, file) {
  const draft = infraDraft()
  let json
  try {
    json = parseLooseJson(text)
  } catch {
    return draft
  }
  if (json === null || typeof json !== 'object') return draft
  for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    const table = json[field]
    if (table === null || typeof table !== 'object') continue
    for (const [name, version] of Object.entries(table)) {
      manifestPackage(draft, name, version, { dev: field === 'devDependencies', field })
    }
  }
  draft.manifest = { kind: 'package.json', name: String(json.name ?? ''), version: String(json.version ?? ''), aliases: [] }
  return draft
}

/** tsconfig*.json -> compilerOptions.paths aliases for the resolver. */
function extractTsconfig(text, file) {
  const draft = infraDraft()
  let json
  try {
    json = parseLooseJson(text)
  } catch {
    return draft
  }
  if (json === null || typeof json !== 'object') return draft
  const options = json.compilerOptions !== null && typeof json.compilerOptions === 'object' ? json.compilerOptions : {}
  const baseUrl = typeof options.baseUrl === 'string' ? options.baseUrl : '.'
  const aliases = []
  const paths = options.paths !== null && typeof options.paths === 'object' ? options.paths : {}
  for (const [pattern, targets] of Object.entries(paths)) {
    if (!Array.isArray(targets)) continue
    const clean = targets.filter((target) => typeof target === 'string')
    if (clean.length > 0) aliases.push({ pattern, targets: clean, baseUrl })
  }
  if (aliases.length === 0 && baseUrl !== '.') aliases.push({ pattern: '*', targets: ['*'], baseUrl })
  draft.manifest = { kind: 'tsconfig', name: baseUrl, aliases }
  return draft
}

/** pyproject.toml -> project metadata and dependency names. */
function extractPyproject(text, file) {
  const draft = infraDraft()
  const lines = text.split(/\r?\n/)
  let section = ''
  let name = ''
  let collecting = false
  for (const raw of lines) {
    const line = raw.trim()
    const header = /^\[([^\]]+)\]$/.exec(line)
    if (header !== null) {
      section = header[1]
      collecting = false
      continue
    }
    if (section === 'project' || section === 'tool.poetry') {
      const identity = /^name\s*=\s*["']([^"']+)["']/.exec(line)
      if (identity !== null && name === '') name = identity[1]
    }
    if (section === 'project' && /^dependencies\s*=\s*\[/.test(line)) {
      collecting = true
      for (const match of line.matchAll(/["']([^"']+)["']/g)) manifestPackage(draft, match[1], '')
      if (line.includes(']')) collecting = false
      continue
    }
    if (collecting) {
      for (const match of line.matchAll(/["']([^"']+)["']/g)) manifestPackage(draft, match[1], '')
      if (line.includes(']')) collecting = false
      continue
    }
    if (section === 'tool.poetry.dependencies' || section === 'project.optional-dependencies') {
      const entry = /^([A-Za-z0-9_.-]+)\s*=\s*(.+)$/.exec(line)
      if (entry !== null && entry[1] !== 'python') manifestPackage(draft, entry[1], entry[2].replace(/["']/g, ''))
    }
  }
  draft.manifest = { kind: 'pyproject.toml', name, aliases: [] }
  return draft
}

/** go.mod -> module path and required modules. */
function extractGoMod(text, file) {
  const draft = infraDraft()
  let name = ''
  let inRequire = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    const module = /^module\s+(\S+)/.exec(line)
    if (module !== null) {
      name = module[1]
      continue
    }
    if (/^require\s*\(/.test(line)) {
      inRequire = true
      continue
    }
    if (inRequire && line === ')') {
      inRequire = false
      continue
    }
    const single = /^require\s+([\w.\-/]+)\s+(v\S+)/.exec(line)
    if (single !== null) {
      manifestPackage(draft, single[1], single[2])
      continue
    }
    if (inRequire) {
      const entry = /^([\w.\-/]+)\s+(v\S+)/.exec(line)
      if (entry !== null) manifestPackage(draft, entry[1], entry[2])
    }
  }
  draft.manifest = { kind: 'go.mod', name, aliases: [] }
  return draft
}

/** Cargo.toml -> crate name and dependency names. */
function extractCargoToml(text, file) {
  const draft = infraDraft()
  let section = ''
  let name = ''
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    const header = /^\[([^\]]+)\]$/.exec(line)
    if (header !== null) {
      section = header[1]
      continue
    }
    if (section === 'package') {
      const identity = /^name\s*=\s*"([^"]+)"/.exec(line)
      if (identity !== null) name = identity[1]
      continue
    }
    if (section === 'dependencies' || section === 'dev-dependencies' || section === 'build-dependencies') {
      const entry = /^([A-Za-z0-9_-]+)\s*=\s*(.+)$/.exec(line)
      if (entry !== null) manifestPackage(draft, entry[1], entry[2].replace(/["'{}]/g, ' ').trim(), { dev: section === 'dev-dependencies' })
    }
  }
  draft.manifest = { kind: 'Cargo.toml', name, aliases: [] }
  return draft
}

/** pom.xml -> artifact identity and dependency artifactIds. */
function extractPom(text, file) {
  const draft = infraDraft()
  const artifact = /<artifactId>([^<]+)<\/artifactId>/.exec(text.replace(/<parent>[\s\S]*?<\/parent>/, ''))
  const name = artifact === null ? '' : artifact[1].trim()
  for (const match of text.matchAll(/<dependency>([\s\S]*?)<\/dependency>/g)) {
    const id = /<artifactId>([^<]+)<\/artifactId>/.exec(match[1])
    const version = /<version>([^<]+)<\/version>/.exec(match[1])
    if (id !== null) manifestPackage(draft, id[1].trim(), version === null ? '' : version[1].trim())
  }
  draft.manifest = { kind: 'pom.xml', name, aliases: [] }
  return draft
}

/** Generic JSON files stay inert; only known manifests contribute. */
function extractJsonManifest(text, file) {
  return infraDraft()
}

/** Generic TOML files stay inert. */
function extractTomlManifest(text, file) {
  return infraDraft()
}

/** Generic XML files stay inert. */
function extractXmlManifest(text, file) {
  return infraDraft()
}

/* -------------------------------------------------------------- dispatch --- */

/**
 * Filename-driven extractors, tried before the language table. Infra files are
 * identified by name far more reliably than by extension: a `docker-compose.yml`
 * and a Kubernetes manifest are both `yaml`, and only the name tells them apart.
 */
const FILE_EXTRACTORS = Object.freeze([
  { name: 'dockerfile', test: (file) => /(^|\/)dockerfile([.-][^/]*)?$/i.test(file) || /\.dockerfile$/i.test(file), run: extractDockerfile },
  { name: 'compose', test: (file) => /(^|\/)(docker-)?compose(?:\.[\w.-]+)?\.ya?ml$/i.test(file), run: extractCompose },
  { name: 'helm-chart', test: (file) => /(^|\/)chart\.ya?ml$/i.test(file), run: extractHelmChart },
  { name: 'kustomize', test: (file) => /(^|\/)kustomization\.ya?ml$/i.test(file), run: extractKustomize },
  { name: 'ci', test: (file) => /(^|\/)\.github\/workflows\/[^/]+\.ya?ml$/i.test(file) || /(^|\/)\.gitlab-ci\.ya?ml$/i.test(file), run: extractCi },
  { name: 'package-json', test: (file) => /(^|\/)package\.json$/i.test(file), run: extractPackageJson },
  { name: 'tsconfig', test: (file) => /(^|\/)tsconfig[^/]*\.json$/i.test(file), run: extractTsconfig },
  { name: 'pyproject', test: (file) => /(^|\/)pyproject\.toml$/i.test(file), run: extractPyproject },
  { name: 'go-mod', test: (file) => /(^|\/)go\.mod$/i.test(file), run: extractGoMod },
  { name: 'cargo', test: (file) => /(^|\/)cargo\.toml$/i.test(file), run: extractCargoToml },
  { name: 'pom', test: (file) => /(^|\/)pom\.xml$/i.test(file), run: extractPom },
  { name: 'yaml', test: (file) => /\.ya?ml$/i.test(file), run: extractYamlDocument },
  { name: 'json', test: (file) => /\.jsonc?$/i.test(file), run: extractJsonManifest },
  { name: 'toml', test: (file) => /\.toml$/i.test(file), run: extractTomlManifest },
  { name: 'xml', test: (file) => /\.xml$/i.test(file), run: extractXmlManifest },
])

/** The filename extractor for `file`, if one applies. */
function fileExtractorFor(file) {
  const path = String(file)
  return FILE_EXTRACTORS.find((entry) => entry.test(path))
}
