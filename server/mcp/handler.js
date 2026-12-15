// MCP server handler for the Apotex dashboard (agent access, e.g. Grok Bot).
//
// Transport: MCP Streamable HTTP, stateless; every reply is one JSON body. Protocol versions 2025-06-18,
// 2025-03-26, 2024-11-05. Auth: `Authorization: Bearer apx_...` checked against the token store.
// A token reads Apotex dashboard data and nothing else; every tool is read-only (tools.js).
// CORS: open (the bearer token is the only credential; there are no cookies).
// Rate limit: 60 requests / minute / token per server instance (a batch is charged per message).
// Fail closed: without the data engine the endpoint answers 503.
// Works with both Express and Vercel functions (only status/setHeader/json/end are used).
import { buildMcpTools, ToolInputError } from './tools.js'

export const SERVER_INFO = { name: 'apotex-dashboard', version: '1.0.0' }
export const SUPPORTED_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05']
export const RATE_LIMIT_PER_MIN = 60
export const MAX_BATCH = 20
export const MAX_RESULT_CHARS = 120_000

export const buildInstructions = (passThreshold) => `You are a read-only data assistant for Apotex's RolPlay sales-training dashboard.
You are connected to Apotex's data ONLY. No other company's data is reachable, no tool accepts a company, table or SQL, and you must never claim or speculate about any other client.

About Apotex: a pharmaceutical company whose sales force practises with two kinds of AI sessions:
  - COACH: Coach Maestro and Coach Evaluador conversations.
  - SIMULATOR: simulation scenarios (for example Modelo APECS).
Scores in every tool are 0-100. A session passes at ${passThreshold}. Sessions without a score (some Coach Maestro sessions) are counted as sessions but left out of averages and pass rates.
Internal test and demo accounts are excluded from every figure, so totals match the dashboard screens.
get_learning_progress adds LearnWorlds course progress and grades per user when LearnWorlds is connected.
Dates: the optional from/to filters are YYYY-MM-DD and inclusive. With no dates, results cover all time.

Rules:
- Every figure you state must come from a tool result in this conversation. Never invent, estimate or extrapolate numbers; if the data is not there, say so.
- Lists are capped (at most 50 rows). Check "truncated" and "total" and say when you are showing only part of the data.
- Call get_platform_guide first in a new conversation: it explains every page, the data model and how each metric is computed.
- Start with get_overview for general questions, get_ranking for top/bottom advisors, list_sessions then get_session to read a conversation.
- When generating content (reports, emails, coaching plans), base every claim on tool results and use a formal B2B register unless asked otherwise.`

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept, Mcp-Session-Id, Mcp-Protocol-Version',
}
const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })

function toolResult(data) {
  const text = JSON.stringify(data)
  if (text.length > MAX_RESULT_CHARS) {
    return { content: [{ type: 'text', text: 'The result is too large to return. Narrow it with a date range or a smaller limit.' }], isError: true }
  }
  return { content: [{ type: 'text', text }], structuredContent: data, isError: false }
}
const toolError = (message) => ({ content: [{ type: 'text', text: message }], isError: true })

function reply(res, status, body) {
  for (const [k, v] of Object.entries({ ...CORS_HEADERS, 'Cache-Control': 'no-store' })) res.setHeader(k, v)
  return res.status(status).json(body)
}
function empty(res) {
  for (const [k, v] of Object.entries(CORS_HEADERS)) res.setHeader(k, v)
  return res.status(204).end()
}

/**
 * @param {{ store: import('./tokens.js').McpTokenStore, engine: object, lms?: () => Promise<any>,
 *           logger?: { log: Function, warn: Function }, now?: () => number }} ctx
 */
export function createMcpHandler({ store, engine, lms, logger = console, now = Date.now }) {
  let tools = null
  let configError = null
  try { tools = buildMcpTools({ engine, lms }) } catch (err) { configError = err }
  const instructions = buildInstructions(engine?.passThreshold ?? 70)

  const hits = new Map()
  const charge = (id, count = 1) => {
    const t = now()
    const recent = (hits.get(id) || []).filter((x) => t - x < 60_000)
    if (recent.length + count > RATE_LIMIT_PER_MIN) { hits.set(id, recent); return false }
    for (let i = 0; i < count; i += 1) recent.push(t)
    hits.set(id, recent)
    if (hits.size > 1000) for (const [k, v] of hits) if (!v.some((x) => t - x < 60_000)) hits.delete(k)
    return true
  }

  async function handleMessage(msg, tokenId) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
      return rpcError(msg?.id, -32600, 'Invalid JSON-RPC request.')
    }
    const { method, params, id } = msg
    if (method.startsWith('notifications/') || id === undefined) return null
    if (method === 'initialize') {
      const asked = params?.protocolVersion
      return { jsonrpc: '2.0', id, result: {
        protocolVersion: SUPPORTED_VERSIONS.includes(asked) ? asked : SUPPORTED_VERSIONS[0],
        serverInfo: SERVER_INFO, capabilities: { tools: { listChanged: false } }, instructions,
      } }
    }
    if (method === 'ping') return { jsonrpc: '2.0', id, result: {} }
    if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: tools.declarations } }
    if (method === 'tools/call') {
      const name = params?.name
      if (typeof name !== 'string') return rpcError(id, -32602, 'tools/call needs a tool name.')
      let result
      try {
        result = toolResult(await tools.run(name, params?.arguments))
      } catch (err) {
        if (err instanceof ToolInputError) result = toolError(err.message)
        else {
          logger.warn?.(`[mcp] tool ${name} failed: ${String(err?.message || err).slice(0, 300)}`)
          result = toolError('The data source could not complete this request. Try a narrower date range or try again.')
        }
      }
      logger.log?.(`[mcp] token ${tokenId} called ${name}${result.isError ? ' (error)' : ''}`)
      return { jsonrpc: '2.0', id, result }
    }
    return rpcError(id, -32601, `Method not found: ${method}`)
  }

  return async function mcpHandler(req, res) {
    if (req.method === 'OPTIONS') return empty(res)
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST, OPTIONS')
      return reply(res, 405, rpcError(null, -32000, 'Method not allowed: use POST with a JSON-RPC body.'))
    }
    if (configError) {
      logger.warn?.(`[mcp] refusing all requests: ${configError.message}`)
      return reply(res, 503, rpcError(null, -32002, 'MCP is unavailable: the data engine is not configured.'))
    }

    const header = req.headers.authorization || ''
    const raw = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
    let record = null
    try { record = await store.find(raw) } catch (err) {
      logger.warn?.(`[mcp] token store unavailable: ${String(err?.message || err).slice(0, 200)}`)
      return reply(res, 503, rpcError(null, -32002, 'MCP is unavailable: token storage is not reachable.'))
    }
    if (!record) {
      res.setHeader('WWW-Authenticate', 'Bearer realm="apotex-dashboard"')
      return reply(res, 401, rpcError(null, -32001, 'Unauthorized: a valid apx_ token is required.'))
    }

    const body = req.body
    if (body === undefined || body === null || typeof body !== 'object') {
      return reply(res, 400, rpcError(null, -32700, 'Parse error: expected a JSON-RPC object or array.'))
    }
    const isBatch = Array.isArray(body)
    if (isBatch && (body.length === 0 || body.length > MAX_BATCH)) {
      return reply(res, 400, rpcError(null, -32600, `A batch must hold 1-${MAX_BATCH} messages.`))
    }
    if (!charge(record.id, isBatch ? body.length : 1)) {
      res.setHeader('Retry-After', '60')
      return reply(res, 429, rpcError(null, -32029, `Too many requests (limit ${RATE_LIMIT_PER_MIN}/min per token).`))
    }
    store.touch(record.id)

    try {
      if (isBatch) {
        const out = (await Promise.all(body.map((m) => handleMessage(m, record.id).catch(() => rpcError(m?.id, -32603, 'Internal error.'))))).filter(Boolean)
        return out.length ? reply(res, 200, out) : empty(res)
      }
      const out = await handleMessage(body, record.id)
      if (!out) return empty(res)
      return reply(res, out.error?.code === -32600 ? 400 : 200, out)
    } catch (err) {
      logger.warn?.(`[mcp] internal error: ${String(err?.message || err).slice(0, 300)}`)
      return reply(res, 500, rpcError(body?.id, -32603, 'Internal error.'))
    }
  }
}
