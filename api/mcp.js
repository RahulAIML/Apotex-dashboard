import { mcpHandler } from '../server/mcp/index.js'

/** POST /api/mcp — MCP (JSON-RPC) endpoint for agents. Auth: Bearer apx_ token. See server/mcp/handler.js. */
export const config = { maxDuration: 60 }
export default mcpHandler
