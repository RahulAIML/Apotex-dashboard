// Tools the MCP connector exposes, for the guide on the Settings screen.
// server/mcp/mcp.test.js fails if this list drifts from server/mcp/tools.js.
export const MCP_TOOLS = [
  'get_platform_guide', 'get_overview', 'get_daily_trend', 'get_score_distribution', 'get_ranking', 'get_activity_performance',
  'list_activities', 'list_exercises', 'list_sessions', 'get_session', 'get_round_stats', 'get_feedback_highlights',
  'list_members', 'get_member_profile', 'get_organization', 'get_business_lines', 'list_assignments', 'get_completion_rates',
  'get_login_activity', 'list_tags', 'get_learning_progress', 'get_course_catalog',
] as const
