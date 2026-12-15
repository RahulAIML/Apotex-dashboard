#!/usr/bin/env node
// Calls every MCP tool on a deployed dashboard and prints a pass/fail table.
//   npm run verify:mcp -- --url https://<host> --token apx_...   (or MCP_URL / MCP_TOKEN in the environment)
const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : undefined }
const base = (arg('url') || process.env.MCP_URL || '').replace(/\/+$/, '')
const token = arg('token') || process.env.MCP_TOKEN
if (!base || !token) { console.error('Usage: npm run verify:mcp -- --url https://<host> --token apx_...'); process.exit(2) }

let id = 0
async function rpc(method, params, auth = token) {
  const res = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${auth}` } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) })
  return { status: res.status, body: await res.json().catch(() => null) }
}
const rows = []
const check = (name, ok, note = '') => rows.push({ check: name, result: ok ? 'PASS' : 'FAIL', note })

check('rejects a missing token', (await rpc('tools/list', {}, '')).status === 401)
check('rejects a wrong token', (await rpc('tools/list', {}, 'apx_wrong')).status === 401)
const init = await rpc('initialize', { protocolVersion: '2025-06-18' })
check('initialize', init.status === 200 && !!init.body?.result?.instructions)
const list = await rpc('tools/list', {})
const tools = list.body?.result?.tools ?? []
check('tools/list', tools.length > 0, `${tools.length} tools`)
for (const t of tools) {
  const args = t.name === 'get_session' ? { session_id: 1 } : {}
  const r = await rpc('tools/call', { name: t.name, arguments: args })
  const res = r.body?.result
  // get_session may legitimately say "No session with that id."; anything else must succeed.
  const ok = r.status === 200 && res && (!res.isError || (t.name === 'get_session' && /No session/.test(res.content?.[0]?.text ?? '')))
  check(`tool ${t.name}`, !!ok, ok ? '' : String(res?.content?.[0]?.text ?? r.status).slice(0, 80))
}
const evil = await rpc('tools/call', { name: 'get_overview', arguments: { sql: 'select 1' } })
check('rejects an unknown argument (sql)', evil.body?.result?.isError === true)
console.table(rows)
process.exit(rows.some((r) => r.result === 'FAIL') ? 1 : 0)
