// Read-only tools exposed to an agent over MCP, Apotex dashboard only.
//
//   · Every tool reads the Apotex engine (engine.js), which already excludes test and internal accounts, so figures
//     match the dashboard screens.
//   · No tool accepts SQL, a table, a client or a tenant. Each declares a closed JSON Schema
//     (additionalProperties: false) and arguments are validated here, so `sql`, `client_id` or `tenant` is REJECTED.
//   · Results are size-capped: lists are limited to MAX_LIMIT rows and text is truncated.
//   · buildMcpTools throws without an engine: a misconfigured server fails closed.
import { isCoach, dayOf, avgScore, passRate, PASS_THRESHOLD } from './engine.js'
import { platformGuide, GUIDE_TOPICS } from './guide.js'

export const MAX_LIMIT = 50
export const DEFAULT_LIMIT = 10
const MAX_TEXT = 1500

export class ToolInputError extends Error {
  constructor(message) { super(message); this.name = 'ToolInputError' }
}

const DATE = (what) => ({ type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: `${what} as YYYY-MM-DD, inclusive. Omit for no bound.` })
const FROM = DATE('Start day')
const TO = DATE('End day')
const LIMIT = (def = DEFAULT_LIMIT) => ({ type: 'integer', minimum: 1, maximum: MAX_LIMIT, default: def, description: `Maximum rows to return (1-${MAX_LIMIT}).` })
const SEARCH = (what) => ({ type: 'string', maxLength: 60, description: `Case-insensitive text to look for in ${what}.` })
const KIND = { type: 'string', enum: ['all', 'coach', 'simulator'], description: 'Which sessions to count: coach sessions, simulator sessions, or all. Default all.' }
const schema = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false })

function validateArgs(toolName, inputSchema, args) {
  if (args === undefined || args === null) args = {}
  if (typeof args !== 'object' || Array.isArray(args)) throw new ToolInputError('Arguments must be an object.')
  const props = inputSchema.properties || {}
  for (const key of Object.keys(args)) {
    if (!Object.prototype.hasOwnProperty.call(props, key)) {
      throw new ToolInputError(`Unknown argument "${key}" for ${toolName}. Allowed: ${Object.keys(props).join(', ') || '(none)'}.`)
    }
  }
  for (const key of inputSchema.required || []) if (args[key] === undefined) throw new ToolInputError(`Missing required argument "${key}".`)
  const out = {}
  for (const [key, def] of Object.entries(props)) {
    let v = args[key]
    if (v === undefined || v === null) continue
    if (def.type === 'string') {
      if (typeof v !== 'string') throw new ToolInputError(`"${key}" must be a string.`)
      v = v.trim()
      if (def.maxLength && v.length > def.maxLength) throw new ToolInputError(`"${key}" is longer than ${def.maxLength} characters.`)
      if (def.pattern && v && !new RegExp(def.pattern).test(v)) throw new ToolInputError(`"${key}" has an invalid format.`)
      if (def.enum && !def.enum.includes(v)) throw new ToolInputError(`"${key}" must be one of: ${def.enum.join(', ')}.`)
      if (v === '') continue
    } else if (def.type === 'integer') {
      if (typeof v !== 'number' || !Number.isInteger(v)) throw new ToolInputError(`"${key}" must be an integer.`)
      if (def.minimum !== undefined && v < def.minimum) throw new ToolInputError(`"${key}" must be at least ${def.minimum}.`)
      if (def.maximum !== undefined && v > def.maximum) throw new ToolInputError(`"${key}" must be at most ${def.maximum}.`)
    }
    out[key] = v
  }
  return out
}

const realDay = (d) => { const t = new Date(`${d}T00:00:00Z`); return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d }
function range(a) {
  const from = a.from || '', to = a.to || ''
  if ((from && !realDay(from)) || (to && !realDay(to))) throw new ToolInputError('Dates must be real days in YYYY-MM-DD format.')
  if (from && to && from > to) throw new ToolInputError('"from" is after "to".')
  return { from, to }
}
const has = (h, n) => String(h ?? '').toLowerCase().includes(String(n).toLowerCase())
const clip = (s, n) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, n)}…` : t }
const limitOf = (a, def = DEFAULT_LIMIT) => Math.min(a.limit ?? def, MAX_LIMIT)
const capped = (rows, limit) => ({ total: rows.length, returned: Math.min(rows.length, limit), truncated: rows.length > limit, rows: rows.slice(0, limit) })

/**
 * @param {{ engine: { load: () => Promise<any> }, lms?: () => Promise<any> }} deps
 *   `lms` returns the LearnWorlds payload (server/lms-learnworlds.js); omit it and that tool reports "not connected".
 */
export function buildMcpTools({ engine, lms }) {
  if (!engine || typeof engine.load !== 'function') throw new Error('MCP tools need the Apotex data engine.')

  const scope = async (a) => {
    const { from, to } = range(a)
    const data = await engine.load()
    const byId = new Map(data.activities.map((x) => [x.ID_Caso_de_Uso, x]))
    const kind = a.kind || 'all'
    const sims = data.sims.filter((s) => {
      const d = dayOf(s.Fecha_y_Hora)
      if (from && d < from) return false
      if (to && d > to) return false
      if (kind === 'all') return true
      return isCoach(byId.get(s.ID_Caso_de_Uso)) === (kind === 'coach')
    })
    return { ...data, sims, byId, from, to }
  }
  const byUser = (sims) => {
    const m = new Map()
    for (const s of sims) {
      const k = (s.Usuario || s.Usuario_Nombre || '?').toLowerCase()
      if (!m.has(k)) m.set(k, { email: s.Usuario || null, name: s.Usuario_Nombre || s.Usuario, sims: [] })
      m.get(k).sims.push(s)
    }
    return [...m.values()]
  }
  const simSummary = (s, byId) => ({
    session_id: s.ID_Sim, user: s.Usuario_Nombre, email: s.Usuario || null, date: dayOf(s.Fecha_y_Hora),
    activity_id: s.ID_Caso_de_Uso, activity: byId.get(s.ID_Caso_de_Uso)?.Caso_de_Uso ?? null,
    type: isCoach(byId.get(s.ID_Caso_de_Uso)) ? 'coach' : 'simulator', score: s.Calificacion || null, passed: s.Calificacion >= PASS_THRESHOLD,
  })

  const defs = [
    {
      name: 'get_overview',
      description: 'Headline figures: sessions, advisors, average score, pass rate, best/worst, members and admins. Optional date range and coach/simulator split.',
      inputSchema: schema({ from: FROM, to: TO, kind: KIND }),
      run: async (a) => {
        const d = await scope(a)
        const sc = d.sims.filter((s) => s.Calificacion > 0)
        return {
          pass_threshold: PASS_THRESHOLD, from: d.from || null, to: d.to || null, kind: a.kind || 'all',
          sessions: d.sims.length, scored_sessions: sc.length, active_advisors: byUser(d.sims).length,
          avg_score: avgScore(d.sims), pass_rate_pct: passRate(d.sims),
          best_score: sc.length ? Math.max(...sc.map((s) => s.Calificacion)) : null, worst_score: sc.length ? Math.min(...sc.map((s) => s.Calificacion)) : null,
          members: d.members.length, activities: d.activities.length,
          admins: d.admins.filter((x) => x.rpa_profile_type === 'admin').length, supervisors: d.admins.filter((x) => x.rpa_profile_type === 'supervisor').length,
        }
      },
    },
    {
      name: 'list_activities',
      description: 'The exercises (simulators and coaches) with their ids, to use as activity_id in other tools.',
      inputSchema: schema(),
      run: async () => {
        const d = await engine.load()
        return capped(d.activities.map((x) => ({ activity_id: x.ID_Caso_de_Uso, name: x.Caso_de_Uso, kind: x.Actividad_Nombre, type: isCoach(x) ? 'coach' : 'simulator' })), MAX_LIMIT)
      },
    },
    {
      name: 'get_activity_performance',
      description: 'Per exercise: sessions, average score and pass rate.',
      inputSchema: schema({ from: FROM, to: TO, kind: KIND }),
      run: async (a) => {
        const d = await scope(a)
        const rows = d.activities.map((x) => {
          const g = d.sims.filter((s) => s.ID_Caso_de_Uso === x.ID_Caso_de_Uso)
          return { activity_id: x.ID_Caso_de_Uso, name: x.Caso_de_Uso, kind: x.Actividad_Nombre, sessions: g.length, avg_score: avgScore(g), pass_rate_pct: passRate(g) }
        }).filter((r) => r.sessions > 0).sort((p, q) => q.sessions - p.sessions)
        return capped(rows, MAX_LIMIT)
      },
    },
    {
      name: 'get_daily_trend',
      description: 'Sessions, average score and pass rate per calendar day.',
      inputSchema: schema({ from: FROM, to: TO, kind: KIND }),
      run: async (a) => {
        const d = await scope(a)
        const days = new Map()
        for (const s of d.sims) { const k = dayOf(s.Fecha_y_Hora); if (k) (days.get(k) ?? days.set(k, []).get(k)).push(s) }
        const rows = [...days].sort(([p], [q]) => p.localeCompare(q)).map(([date, g]) => ({ date, sessions: g.length, avg_score: avgScore(g), pass_rate_pct: passRate(g) }))
        return { total: rows.length, returned: Math.min(rows.length, 366), truncated: rows.length > 366, rows: rows.slice(-366) }
      },
    },
    {
      name: 'get_ranking',
      description: 'Advisors ranked by average score (top or bottom), with sessions, pass rate and best score.',
      inputSchema: schema({ from: FROM, to: TO, kind: KIND, order: { type: 'string', enum: ['top', 'bottom'], description: 'top = highest average first (default).' }, min_sessions: { type: 'integer', minimum: 1, maximum: 100, description: 'Only advisors with at least this many sessions. Default 1.' }, limit: LIMIT() }),
      run: async (a) => {
        const d = await scope(a)
        const rows = byUser(d.sims).map((u) => ({ user: u.name, email: u.email, sessions: u.sims.length, avg_score: avgScore(u.sims), pass_rate_pct: passRate(u.sims), best_score: Math.max(0, ...u.sims.map((s) => s.Calificacion || 0)) }))
          .filter((r) => r.sessions >= (a.min_sessions ?? 1) && r.avg_score > 0)
          .sort((p, q) => (a.order === 'bottom' ? p.avg_score - q.avg_score : q.avg_score - p.avg_score))
        return capped(rows, limitOf(a))
      },
    },
    {
      name: 'list_sessions',
      description: 'Sessions (newest first) with user, date, activity, type and score. Use get_session for the conversation.',
      inputSchema: schema({ from: FROM, to: TO, kind: KIND, search: SEARCH('the advisor name or email'), activity_id: { type: 'integer', minimum: 1, maximum: 100000, description: 'An activity_id from list_activities.' }, limit: LIMIT() }),
      run: async (a) => {
        const d = await scope(a)
        const rows = d.sims
          .filter((s) => (a.activity_id ? s.ID_Caso_de_Uso === a.activity_id : true))
          .filter((s) => (a.search ? has(s.Usuario_Nombre, a.search) || has(s.Usuario, a.search) : true))
          .sort((p, q) => String(q.Fecha_y_Hora).localeCompare(String(p.Fecha_y_Hora)))
          .map((s) => simSummary(s, d.byId))
        return capped(rows, limitOf(a))
      },
    },
    {
      name: 'get_session',
      description: 'One session: score and the questions, answers, points and feedback of each round.',
      inputSchema: schema({ session_id: { type: 'integer', minimum: 1, maximum: 2147483647, description: 'A session_id from list_sessions.' } }, ['session_id']),
      run: async (a) => {
        const d = await engine.load()
        const byId = new Map(d.activities.map((x) => [x.ID_Caso_de_Uso, x]))
        const s = d.sims.find((x) => x.ID_Sim === a.session_id)
        if (!s) throw new ToolInputError('No session with that id.')
        const rounds = []
        for (let i = 1; i <= 6; i += 1) {
          if (s[`Pregunta_${i}`] || s[`Respuesta_${i}`]) rounds.push({ round: i, question: clip(s[`Pregunta_${i}`], MAX_TEXT), answer: clip(s[`Respuesta_${i}`], MAX_TEXT), points: s[`Puntos_${i}`] ?? null, feedback: clip(s[`Retroalimentacion_${i}`], MAX_TEXT) })
        }
        return { ...simSummary(s, byId), diagnosis: clip(s.Diagnostico_Final, MAX_TEXT), total_points: s.Puntos_Totales ?? null, rounds }
      },
    },
    {
      name: 'list_members',
      description: 'The registered Apotex members (advisors).',
      inputSchema: schema({ search: SEARCH('the member name or email'), limit: LIMIT() }),
      run: async (a) => {
        const d = await engine.load()
        const rows = d.members
          .filter((m) => (a.search ? has(m.mb_name ?? m.mb_nombre, a.search) || has(m.mb_email, a.search) : true))
          .map((m) => ({ name: m.mb_name ?? m.mb_nombre ?? null, email: m.mb_email }))
        return capped(rows, limitOf(a))
      },
    },
    {
      name: 'get_learning_progress',
      description: 'LearnWorlds course progress and grades per user (0-100), with their simulator and coach averages. Needs LearnWorlds to be connected.',
      inputSchema: schema({ search: SEARCH('the user name or email'), limit: LIMIT() }),
      run: async (a) => {
        const payload = lms ? await lms() : null
        if (!payload?.configured) return { configured: false, message: 'LearnWorlds is not connected on this deployment.' }
        const d = await engine.load()
        const byEmail = new Map(byUser(d.sims).map((u) => [String(u.email ?? '').toLowerCase(), u]))
        const rows = payload.users
          .filter((u) => (a.search ? has(u.name, a.search) || has(u.email, a.search) : true))
          .map((u) => {
            const grades = u.courses.map((c) => c.grade).filter((g) => g !== null)
            const sim = byEmail.get(u.email ?? '')
            return {
              user: u.name, email: u.email, courses_enrolled: u.courses.length, courses_completed: u.courses.filter((c) => c.status === 'completed').length,
              avg_grade: grades.length ? Math.round((grades.reduce((x, y) => x + y, 0) / grades.length) * 10) / 10 : null,
              courses: u.courses.map((c) => ({ course: c.courseTitle, status: c.status, progress_pct: c.progressRate, grade: c.grade })),
              roleplay_sessions: sim?.sims.length ?? 0, roleplay_avg_score: sim ? avgScore(sim.sims) : null,
            }
          })
        return { configured: true, ...capped(rows, limitOf(a)) }
      },
    },

    {
      name: 'get_platform_guide',
      description: 'START HERE. Explains the whole Apotex platform: what it is, every dashboard page, the data model, how each metric is computed, the organization, LearnWorlds and this connector. Read it before answering questions about how things work.',
      inputSchema: schema({ topic: { type: 'string', enum: GUIDE_TOPICS, description: 'One topic, or "all" (default).' } }),
      run: async (a) => platformGuide(a.topic || 'all', { passThreshold: PASS_THRESHOLD, tools: defs.map((d) => d.name), lms: Boolean(lms) }),
    },
    {
      name: 'get_score_distribution',
      description: 'How many scored sessions fall in each score band (0-9, 10-19 ... 90-100) plus pass/fail counts.',
      inputSchema: schema({ from: FROM, to: TO, kind: KIND }),
      run: async (a) => {
        const d = await scope(a)
        const sc = d.sims.filter((s) => s.Calificacion > 0)
        const bands = Array.from({ length: 10 }, (_, i) => ({ band: i === 9 ? '90-100' : `${i * 10}-${i * 10 + 9}`, sessions: 0 }))
        for (const s of sc) bands[Math.min(9, Math.floor(s.Calificacion / 10))].sessions += 1
        return { scored_sessions: sc.length, pass_threshold: PASS_THRESHOLD, passed: sc.filter((s) => s.Calificacion >= PASS_THRESHOLD).length, failed: sc.filter((s) => s.Calificacion < PASS_THRESHOLD).length, bands }
      },
    },
    {
      name: 'get_round_stats',
      description: 'Average points and share of rounds with points, for each interaction round (1-6) of the evaluator exercises.',
      inputSchema: schema({ from: FROM, to: TO, kind: KIND }),
      run: async (a) => {
        const d = await scope(a)
        return { rows: [1, 2, 3, 4, 5, 6].map((i) => {
          const v = d.sims.map((s) => s[`Puntos_${i}`]).filter((x) => typeof x === 'number' && !Number.isNaN(x))
          return { round: i, rounds_scored: v.length, avg_points: v.length ? Math.round((v.reduce((x, y) => x + y, 0) / v.length) * 100) / 100 : null, with_points_pct: v.length ? Math.round((v.filter((x) => x > 0).length / v.length) * 100) : null }
        }).filter((r) => r.rounds_scored > 0) }
      },
    },
    {
      name: 'get_feedback_highlights',
      description: 'Coaching feedback given to advisors, per round, lowest-scoring first (or highest with order=top). Shows what the coach said and what the advisor answered.',
      inputSchema: schema({ from: FROM, to: TO, kind: KIND, search: SEARCH('the advisor name'), order: { type: 'string', enum: ['top', 'bottom'], description: 'bottom = lowest points first (default).' }, limit: LIMIT() }),
      run: async (a) => {
        const d = await scope(a)
        const rows = []
        for (const s of d.sims) {
          if (a.search && !has(s.Usuario_Nombre, a.search)) continue
          for (let i = 1; i <= 6; i += 1) {
            const pts = s[`Puntos_${i}`], fb = s[`Retroalimentacion_${i}`]
            if (typeof pts !== 'number' || Number.isNaN(pts) || !fb) continue
            rows.push({ session_id: s.ID_Sim, user: s.Usuario_Nombre, date: dayOf(s.Fecha_y_Hora), round: i, question: clip(s[`Pregunta_${i}`], 400), answer: clip(s[`Respuesta_${i}`], 400), feedback: clip(fb, 600), points: pts })
          }
        }
        rows.sort((p, q) => (a.order === 'top' ? q.points - p.points : p.points - q.points))
        return capped(rows, limitOf(a))
      },
    },
    {
      name: 'get_organization',
      description: 'The organization: administrators and supervisors with their parent and how many members each manages (flat list with parent_id), plus counts by profile type.',
      inputSchema: schema({ search: SEARCH('the name or email'), limit: LIMIT(50) }),
      run: async (a) => {
        const d = await engine.load()
        const perAdmin = new Map()
        for (const m of d.members) perAdmin.set(m.mb_admin, (perAdmin.get(m.mb_admin) ?? 0) + 1)
        const types = {}
        for (const x of d.admins) types[x.rpa_profile_type] = (types[x.rpa_profile_type] ?? 0) + 1
        const rows = d.admins.filter((x) => (a.search ? has(x.rpa_full_name, a.search) || has(x.rpa_email, a.search) : true))
          .map((x) => ({ id: x.rpa_id, name: x.rpa_full_name, email: x.rpa_email, profile_type: x.rpa_profile_type, parent_id: x.rpa_parent || null, site: x.rpa_sede || null, members_managed: perAdmin.get(x.rpa_id) ?? 0 }))
        return { counts_by_type: types, members_total: d.members.length, ...capped(rows, limitOf(a, 50)) }
      },
    },
    {
      name: 'get_business_lines',
      description: 'Members grouped by business line (and optionally route / city), with their session counts and average score.',
      inputSchema: schema({ group_by: { type: 'string', enum: ['line', 'route', 'city', 'branch', 'designation'], description: 'Default line.' }, from: FROM, to: TO, kind: KIND }),
      run: async (a) => {
        const d = await scope(a)
        const key = { line: 'mb_line', route: 'mb_route', city: 'mb_city', branch: 'mb_branch', designation: 'mb_designation' }[a.group_by || 'line']
        const emailGroup = new Map(d.members.map((m) => [String(m.mb_email).toLowerCase(), m[key] || '(none)']))
        const groups = new Map()
        for (const m of d.members) { const g = m[key] || '(none)'; (groups.get(g) ?? groups.set(g, { members: 0, sims: [] }).get(g)).members += 1 }
        for (const s of d.sims) { const g = emailGroup.get(String(s.Usuario).toLowerCase()); if (g) groups.get(g).sims.push(s) }
        const rows = [...groups].map(([group, v]) => ({ group, members: v.members, sessions: v.sims.length, avg_score: avgScore(v.sims), pass_rate_pct: passRate(v.sims) })).sort((p, q) => q.members - p.members)
        return capped(rows, MAX_LIMIT)
      },
    },
    {
      name: 'get_member_profile',
      description: 'Everything about one person: member record (role, branch, city, route, line, status, last login), session totals split by coach/simulator, per-exercise results, assignments, and LearnWorlds courses and grades.',
      inputSchema: schema({ email: { type: 'string', maxLength: 120, description: 'The person\'s email, as shown by list_members or get_ranking.' } }, ['email']),
      run: async (a) => {
        const email = a.email.toLowerCase()
        const d = await engine.load()
        const byId = new Map(d.activities.map((x) => [x.ID_Caso_de_Uso, x]))
        const m = d.members.find((x) => String(x.mb_email).toLowerCase() === email)
        const mine = d.sims.filter((s) => String(s.Usuario).toLowerCase() === email)
        if (!m && !mine.length) throw new ToolInputError('No member or sessions found for that email.')
        const ex = await engine.extras?.()
        const split = (kind) => { const g = mine.filter((s) => isCoach(byId.get(s.ID_Caso_de_Uso)) === (kind === 'coach')); return { sessions: g.length, avg_score: avgScore(g), pass_rate_pct: passRate(g) } }
        const perActivity = d.activities.map((x) => { const g = mine.filter((s) => s.ID_Caso_de_Uso === x.ID_Caso_de_Uso); return { activity: x.Caso_de_Uso, kind: x.Actividad_Nombre, sessions: g.length, avg_score: avgScore(g) } }).filter((r) => r.sessions)
        const payload = lms ? await lms().catch(() => null) : null
        const lw = payload?.configured ? payload.users.find((u) => u.email === email) : null
        return {
          member: m ? { name: m.mb_fullname, email: m.mb_email, employee_code: m.mb_employee_code, designation: m.mb_designation, status: m.mb_status, branch: m.mb_branch, city: m.mb_city, route: m.mb_route, line: m.mb_line, last_login: m.mb_last_login, created: m.mb_date_create } : null,
          simulator: split('simulator'), coach: split('coach'), per_activity: perActivity,
          first_session: mine.length ? mine.map((s) => dayOf(s.Fecha_y_Hora)).sort()[0] : null, last_session: mine.length ? mine.map((s) => dayOf(s.Fecha_y_Hora)).sort().pop() : null,
          assignments: (ex?.assignments ?? []).filter((x) => String(x.mb_email).toLowerCase() === email).slice(0, 30).map((x) => ({ title: x.simv_title, type: x.simv_type, status: x.status, score: x.score, completed_at: x.completed_at })),
          learnworlds: payload?.configured ? (lw ? { courses: lw.courses.map((c) => ({ course: c.courseTitle, status: c.status, progress_pct: c.progressRate, grade: c.grade, completed_at: c.completedAt })) } : { courses: [], note: 'No LearnWorlds account with this email.' }) : { configured: false },
        }
      },
    },
    {
      name: 'list_assignments',
      description: 'Exercises assigned to members and whether each is completed or pending, with the score.',
      inputSchema: schema({ status: { type: 'string', enum: ['completed', 'pending'], description: 'Only this status.' }, search: SEARCH('the member name, email or exercise title'), limit: LIMIT() }),
      run: async (a) => {
        const ex = await engine.extras()
        if (!ex.assignments) return { available: false, message: 'Assignments could not be loaded right now.' }
        const rows = ex.assignments.filter((x) => (a.status ? x.status === a.status : true)).filter((x) => (a.search ? has(x.mb_fullname, a.search) || has(x.mb_email, a.search) || has(x.simv_title, a.search) : true))
          .map((x) => ({ member: x.mb_fullname, email: x.mb_email, exercise: x.simv_title, type: x.simv_type, status: x.status, score: x.score, assigned_at: x.asim_datetime, completed_at: x.completed_at }))
        return { available: true, ...capped(rows, limitOf(a)) }
      },
    },
    {
      name: 'get_completion_rates',
      description: 'Per exercise: how many members were assigned, completed and not started, and the completion percentage.',
      inputSchema: schema(),
      run: async () => {
        const ex = await engine.extras()
        if (!ex.completion) return { available: false, message: 'Completion rates could not be loaded right now.' }
        return { available: true, ...capped(ex.completion.map((x) => ({ exercise: x.activity_name, type: x.activity_type, assigned: x.assigned, completed: x.completed, not_started: x.not_started, completion_pct: x.completion_pct })), MAX_LIMIT) }
      },
    },
    {
      name: 'get_login_activity',
      description: 'Platform logins per month: total logins and unique users, by user type.',
      inputSchema: schema(),
      run: async () => {
        const ex = await engine.extras()
        if (!ex.logins) return { available: false, message: 'Login activity could not be loaded right now.' }
        return { available: true, summary: ex.logins.summary, ...capped(ex.logins.monthly.map((x) => ({ month: x.month, logins: x.logins, unique_users: x.unique_users, user_type: x.user_type })), MAX_LIMIT) }
      },
    },
    {
      name: 'list_tags',
      description: 'The member tags (segments) with how many members each has.',
      inputSchema: schema(),
      run: async () => {
        const ex = await engine.extras()
        if (!ex.tags) return { available: false, message: 'Tags could not be loaded right now.' }
        const f = (t) => t.map((x) => ({ id: x.id, name: x.name, description: x.description, members: x.member_count ?? null }))
        return { available: true, tag1: f(ex.tags.tag1), tag2: f(ex.tags.tag2) }
      },
    },
    {
      name: 'list_exercises',
      description: 'The exercise catalogue as configured on the platform: title, type, status, total sessions and assigned users.',
      inputSchema: schema(),
      run: async () => {
        const ex = await engine.extras()
        if (!ex.exercises) return { available: false, message: 'The exercise catalogue could not be loaded right now.' }
        return { available: true, ...capped(ex.exercises.map((x) => ({ id: x.simv_id, title: x.simv_title, description: clip(x.simv_desc, 300), type: x.simv_type, main_activity: x.simv_main_activity, active: x.simv_status === 1, created: x.simv_datetime, total_sessions: x.total_sessions, assigned_users: x.assigned_users })), MAX_LIMIT) }
      },
    },
    {
      name: 'get_course_catalog',
      description: 'LearnWorlds courses with how many users are enrolled, completed, and the average grade. Needs LearnWorlds to be connected.',
      inputSchema: schema(),
      run: async () => {
        const payload = lms ? await lms() : null
        if (!payload?.configured) return { configured: false, message: 'LearnWorlds is not connected on this deployment.' }
        const rows = payload.courses.map((c) => {
          const e = payload.users.flatMap((u) => u.courses.filter((x) => x.courseId === c.id))
          const g = e.map((x) => x.grade).filter((x) => x !== null)
          return { course_id: c.id, title: c.title, enrolled: e.length, completed: e.filter((x) => x.status === 'completed').length, avg_grade: g.length ? Math.round((g.reduce((x, y) => x + y, 0) / g.length) * 10) / 10 : null }
        })
        return { configured: true, ...capped(rows, MAX_LIMIT) }
      },
    },
  ]

  const table = new Map(defs.map((t) => [t.name, t]))
  return {
    declarations: defs.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } })),
    names: defs.map((t) => t.name),
    async run(name, args) {
      const tool = table.get(name)
      if (!tool) throw new ToolInputError(`Unknown tool "${name}".`)
      return tool.run(validateArgs(name, tool.inputSchema, args))
    },
  }
}
