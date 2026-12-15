// Wires the MCP pieces to the dashboard's own database and LearnWorlds connector. Shared by the Vercel functions
// (api/mcp.js, api/admin/mcp-tokens.js) and the Node server (server.js) so both behave the same.
import { initializePool } from '../../auth-server.js'
import { lmsUsersWithProgress } from '../lms-learnworlds.js'
import { McpTokenStore } from './tokens.js'
import { createEngine } from './engine.js'
import { createMcpHandler } from './handler.js'
import { createTokenAdmin } from './admin.js'

let parts = null
function build() {
  if (parts) return parts
  const store = new McpTokenStore({ query: (...a) => initializePool().query(...a) })
  const engine = createEngine()
  const lms = () => lmsUsersWithProgress(process.env)
  parts = { store, mcp: createMcpHandler({ store, engine, lms }), admin: createTokenAdmin({ store }) }
  return parts
}
export const mcpHandler = (req, res) => build().mcp(req, res)
export const mcpTokensHandler = (req, res) => build().admin(req, res)
