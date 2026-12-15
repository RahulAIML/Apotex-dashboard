// Tools the MCP connector exposes, for the guide on the Settings screen.
// server/mcp/mcp.test.js fails if this list drifts from server/mcp/tools.js.
export const MCP_TOOLS = [
  'get_overview', 'list_activities', 'get_activity_performance', 'get_daily_trend', 'get_ranking',
  'list_sessions', 'get_session', 'list_members', 'get_learning_progress',
] as const
