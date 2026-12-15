// The platform guide an agent reads first (get_platform_guide). Keep it factual: it describes what the dashboard does today.
export const GUIDE_TOPICS = ['all', 'overview', 'pages', 'data_model', 'metrics', 'organization', 'learning', 'connector']

export function platformGuide(topic, { passThreshold, tools, lms }) {
  const sections = {
    overview: `Apotex Analytics Intelligence is a read-only dashboard over RolPlay, an AI sales-training platform. Apotex advisors (medical representatives) practise with AI: SIMULATORS (a scenario such as Modelo APECS, a doctor-visit simulation) and COACHES (Coach Maestro teaches a product conversationally; Coach Evaluador tests knowledge of a product and scores each answer). The dashboard shows how much they practise, how well they score, who is on the team, and (when connected) their LearnWorlds course progress. The people who manage it are administrators and supervisors; advisors are "members".`,
    pages: {
      '/ (Overview)': 'Headline KPIs: sessions, advisors, average score, pass rate, trend over time, score distribution. Tools: get_overview, get_daily_trend, get_score_distribution.',
      '/simulations': 'All sessions with scores and the conversation of each. Tools: list_sessions, get_session.',
      '/conversational': 'Conversational (coach) sessions. Tools: list_sessions with kind=coach.',
      '/leaderboard': 'Advisors ranked by average score. Tool: get_ranking.',
      '/activities': 'Per-exercise results and completion. Tools: get_activity_performance, get_completion_rates, list_exercises, list_assignments.',
      '/organization': 'Administrators, supervisors and who manages which members. Tools: get_organization, list_members.',
      '/coaching': 'Coaching feedback per round. Tools: get_feedback_highlights, get_round_stats.',
      '/learning': 'LearnWorlds course progress and grades per user next to simulator and coach results. Tools: get_learning_progress, get_course_catalog, get_member_profile.',
      '/business-lines': 'Members and results grouped by business line. Tool: get_business_lines.',
      '/reports and /executive-report': 'Printable summaries built from the same figures; no extra data.',
      '/settings': 'Language, theme and (for admins) agent access tokens for this connector.',
    },
    data_model: {
      session: 'One run of an exercise by one member: user, date, exercise (activity_id), score 0-100, diagnosis, and up to 6 rounds, each with a question, the advisor answer, points and coach feedback.',
      exercises: 'Simulator: Modelo APECS (id 71). Coach Maestro: Periamid (174), Enfermedad de Parkinson (175), Neristren (176). Coach Evaluador: Evaluación de Productos 1 (111) and 2 (128), plus product evaluators Arabrixen (470), Apodrolen D (471), Cluminol (475), Divertex (476), Periamid (485). The legacy "APECS - Periamid" duplicate is excluded.',
      member: 'An advisor: name, email, employee code, designation, branch, city, route, business line, status, last login, and the administrator who manages them.',
      administrator: 'Profile types: admin, supervisor, tenant, enradmin, dev. Each has a parent administrator, which forms the organization tree.',
      assignment: 'An exercise assigned to a member, pending or completed (with score).',
      sources: 'Sessions and people come from the RolPlay simulator API and PHP bridge (database rolplay_apotex_robin and the simulator databases). LearnWorlds comes from the Apotex LearnWorlds school.',
    },
    metrics: {
      scores: `All scores are 0-100. A session passes at ${passThreshold}.`,
      unscored: 'Some Coach Maestro sessions carry no score in the simulator; the real score is taken from the bridge when it exists. Sessions with no score count as sessions but are excluded from average score and pass rate.',
      average_score: 'Mean of the scored sessions, rounded. pass_rate_pct = scored sessions >= threshold / scored sessions.',
      active_advisors: 'Distinct advisors with at least one session in the period.',
      test_accounts: 'Internal and test accounts are excluded everywhere: names on a blocklist (pilots, testers), emails that are not @apotex.com, and rolplay.net / rolplay.com staff.',
      dates: 'from/to are YYYY-MM-DD, inclusive, on the calendar day of the stored timestamp; no timezone conversion.',
    },
    organization: 'Administrators form a tree through parent_id (supervisors under admins/tenants). Each member is managed by one administrator (members_managed in get_organization). Business line, route, city and branch group members commercially (get_business_lines).',
    learning: lms
      ? 'LearnWorlds is connected. Per user: courses enrolled/completed, progress 0-100 and grade 0-100 (a course with no graded unit has grade null, not 0). Users are matched to RolPlay sessions by email. Tools: get_learning_progress, get_course_catalog, get_member_profile.'
      : 'LearnWorlds is not connected on this deployment (LMS_API_URL, LMS_CLIENT_ID and LMS_CLIENT_SECRET are not set), so learning tools answer configured:false.',
    connector: `This connector is read-only: it cannot create, change or delete anything, accepts no SQL, and sees Apotex data only. Tools: ${tools.join(', ')}. Lists are capped at 50 rows; check "truncated". Typical flow: get_platform_guide, get_overview, then drill down (get_ranking -> get_member_profile -> list_sessions -> get_session).`,
  }
  if (topic === 'all') return sections
  return { [topic]: sections[topic] }
}
