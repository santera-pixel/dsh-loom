// Minimal fake of the two harness services Loom mounts against.
//
// The plugin is written against the real Cordis context, but the parts it uses
// are small: `webServer.register` hands back a disposer, `tools.register` the
// same, `ctx.effect` runs a cleanup later, and `ctx.get(name)` resolves a
// service. This harness records all of it so tests can call the HTTP handler
// with plain Node request/response shapes.

import { EventEmitter } from 'node:events'

/** One recorded registration plus its disposer. */
function record(kind, value) {
  const entry = { kind, value, disposed: false }
  entry.dispose = () => {
    entry.disposed = true
  }
  return entry
}

/** A request object shaped like the one the web server passes in. */
function fakeRequest({ method = 'GET', url = '/', body, headers = {} }) {
  const request = new EventEmitter()
  request.method = method
  request.url = url
  request.headers = { 'content-type': 'application/json', ...headers }
  request.destroy = () => {
    request.destroyed = true
  }
  process.nextTick(() => {
    if (request.destroyed) return
    if (body !== undefined) {
      const text = typeof body === 'string' ? body : JSON.stringify(body)
      request.emit('data', Buffer.from(text, 'utf8'))
    }
    request.emit('end')
  })
  return request
}

/** A response object that resolves once the handler ends it. */
function fakeResponse() {
  const chunks = []
  const response = {
    status: 0,
    headers: {},
    writeHead(status, headers) {
      response.status = status
      response.headers = headers || {}
    },
    end(text) {
      if (text !== undefined) chunks.push(Buffer.isBuffer(text) ? text : Buffer.from(String(text), 'utf8'))
      response.done(Buffer.concat(chunks).toString('utf8'))
    },
    on() {},
    once() {},
  }
  const promise = new Promise((resolvePromise) => {
    response.done = resolvePromise
  })
  response.promise = promise
  return response
}

/** Call one route handler and decode the JSON reply. */
export async function callRoute(handler, options) {
  const response = fakeResponse()
  await handler(fakeRequest(options), response)
  const text = await response.promise
  let json
  try {
    json = text === '' ? null : JSON.parse(text)
  } catch {
    json = null
  }
  return { status: response.status, headers: response.headers, text, json }
}

/** Build a fake context and collect what the plugin registers. */
export function createFakeCtx() {
  const routes = []
  const tools = []
  const effects = []
  const services = {}

  const webServer = {
    register(route) {
      const entry = record('route', route)
      routes.push(entry)
      return entry.dispose
    },
    getOrigin() {
      return 'http://127.0.0.1:0'
    },
    tapIndex() {},
  }

  const toolService = {
    register(definition, options) {
      const entry = record('tool', { definition, options })
      tools.push(entry)
      return entry.dispose
    },
    schemas() {
      return tools.filter((entry) => !entry.disposed).map((entry) => entry.value.definition)
    },
    async execute(input) {
      const tool = tools.find((entry) => entry.value.definition.name === input.name)
      if (tool === undefined) throw new Error(`unknown tool: ${input.name}`)
      return tool.value.definition.execute(input.arguments ?? {}, {})
    },
  }

  services.webServer = webServer
  services.tools = toolService

  const ctx = {
    webServer,
    tools: toolService,
    get(name) {
      return services[name]
    },
    effect(fn, label) {
      const dispose = fn()
      effects.push({ label, dispose })
      return dispose
    },
    on() {
      return () => {}
    },
  }

  return {
    ctx,
    routes,
    tools,
    effects,
    services,
    /** The single prefix route the plugin mounts. */
    route() {
      const found = routes.find((entry) => entry.value && entry.value.kind === 'prefix')
      return found === undefined ? undefined : found.value
    },
    tool(name) {
      const found = tools.find((entry) => entry.value.definition.name === name)
      return found === undefined ? undefined : found.value.definition
    },
    disposeAll() {
      for (const entry of [...routes, ...tools]) entry.dispose()
      for (const effect of effects.splice(0)) {
        if (typeof effect.dispose === 'function') effect.dispose()
      }
    },
  }
}

/** Tiny assertion helper with a running count. */
export function createChecker() {
  let passed = 0
  const failures = []
  const check = (label, condition, detail) => {
    if (condition) {
      passed += 1
      return true
    }
    failures.push({ label, detail })
    return false
  }
  return {
    check,
    equal(label, actual, expected) {
      return check(label, Object.is(actual, expected), `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)
    },
    get passed() {
      return passed
    },
    get failures() {
      return failures
    },
  }
}

/** Wait until `probe()` returns truthy, or throw after `timeoutMs`. */
export async function waitFor(probe, { timeoutMs = 20000, intervalMs = 100 } = {}) {
  const started = Date.now()
  for (;;) {
    const value = await probe()
    if (value) return value
    if (Date.now() - started > timeoutMs) throw new Error(`waitFor timed out after ${timeoutMs}ms`)
    await new Promise((resolvePromise) => setTimeout(resolvePromise, intervalMs))
  }
}
