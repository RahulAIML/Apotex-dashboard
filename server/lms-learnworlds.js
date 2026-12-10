/**
 * LearnWorlds connector for the Apotex dashboard (server side only).
 *
 * Ported from the RolPlay self-service dashboard (lib/lms-learnworlds.ts), which is where the LearnWorlds API shape
 * was verified against a live school. Same endpoints, same credential names, same token exchange. Differences:
 * this app is single-tenant, so there is no tenant key, and the result is shaped per USER (what the dashboard needs
 * to put course progress and grades next to simulator and coach results), not per course.
 *
 * Endpoints that exist (do not invent others):
 *   POST /oauth2/access_token                     client_credentials, header Lw-Client
 *   GET  /admin/api/v2/courses                    { data[{id, title}], meta }
 *   GET  /admin/api/v2/users                      { data[{id, email, first_name, last_name, username}], meta }
 *   GET  /admin/api/v2/users/{userId}/progress    { data[progress row] }, 404 when the user has no progress
 * A progress row: { course_id, status, progress_rate, average_score_rate, completed_units, total_units,
 *                   time_on_course, completed_at }.  status in {completed, not_started, not_completed};
 *                   progress_rate and average_score_rate are 0-100; completed_at is unix SECONDS.
 *
 * Credentials (environment variables, set in Vercel; never sent to the browser):
 *   LMS_API_URL        the school, e.g. https://academiaapotex.learnworlds.com (only the origin is used)
 *   LMS_CLIENT_ID      sent as the Lw-Client header on every call
 *   LMS_CLIENT_SECRET  needed unless LMS_ACCESS_TOKEN is given
 *   LMS_ACCESS_TOKEN   optional static token: skips the client_credentials exchange
 * LMS_APOTEX_* is accepted too (and wins), so the values the self-service dashboard uses for its "apotex" tenant work as-is.
 *
 * Shapes (the browser's copy is src/api/lmsTypes.ts):
 *   payload   { configured, generatedAt, courses: [{id, title}], users: [user] }
 *   user      { id, email|null, name|null, courses: [courseProgress] }
 *   courseProgress { courseId, courseTitle, status: 'completed'|'in_progress'|'not_started', progressRate|null, grade|null,
 *                    completedUnits|null, totalUnits|null, timeOnCourse|null, completedAt|null }
 */

export const EMPTY_LMS = { configured: false, generatedAt: '', courses: [], users: [] }

const TIMEOUT_MS = 25_000
const CONCURRENCY = 8
const MAX_PAGES = 40
const ENV_PREFIXES = ['LMS_APOTEX', 'LMS']

function pick(env, suffix) {
  for (const p of ENV_PREFIXES) {
    const v = env[`${p}_${suffix}`]
    if (v && v.trim()) return v.trim()
  }
  return undefined
}

/** Credentials from the environment, or null when the LMS is not configured (the UI shows its empty state). */
export function resolveLmsCredentials(env) {
  const rawUrl = pick(env, 'API_URL')
  const clientId = pick(env, 'CLIENT_ID')
  const clientSecret = pick(env, 'CLIENT_SECRET')
  const accessToken = pick(env, 'ACCESS_TOKEN')
  if (!rawUrl) return null
  if (!accessToken && !(clientId && clientSecret)) return null

  // Reduce to the origin so a pasted ".../admin/api/" cannot become /admin/api/admin/api/v2.
  let origin
  try {
    origin = new URL(rawUrl.includes('://') ? rawUrl : `https://${rawUrl}`).origin
  } catch {
    return null
  }
  return { origin, clientId: clientId ?? '', clientSecret: clientSecret ?? '', accessToken }
}

// ── transport ────────────────────────────────────────────────────────────────

const tokenCache = new Map()
const tokenInflight = new Map()

/** One exchange at a time per school: the first calls of a run start in parallel and must share it. */
function fetchAccessToken(creds, f) {
  const key = `${creds.origin}|${creds.clientId}`
  const hit = tokenCache.get(key)
  if (hit && hit.expiresAt > Date.now() + 60_000) return Promise.resolve(hit.token)
  const flying = tokenInflight.get(key)
  if (flying) return flying
  const job = exchangeToken(creds, f, key).finally(() => tokenInflight.delete(key))
  tokenInflight.set(key, job)
  return job
}

/** LearnWorlds requires the Lw-Client header even on the token call. */
async function exchangeToken(creds, f, key) {
  const res = await f(`${creds.origin}/oauth2/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Lw-Client': creds.clientId },
    body: new URLSearchParams({
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      grant_type: 'client_credentials',
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`LMS token exchange failed (${res.status})`)   // the body is not echoed: it can carry account details
  const json = await res.json()
  const token = json?.access_token ?? json?.tokenData?.access_token
  if (!token) throw new Error('LMS token exchange returned no access_token')
  const ttl = Number(json?.expires_in ?? json?.tokenData?.expires_in ?? 3600)
  tokenCache.set(key, { token, expiresAt: Date.now() + ttl * 1000 })
  return token
}

class LmsHttpError extends Error {
  constructor(status, path) {
    super(`LMS GET ${path} failed (${status})`)
    this.status = status
  }
}

async function apiGet(creds, path, f) {
  const token = creds.accessToken ?? (await fetchAccessToken(creds, f))
  const res = await f(`${creds.origin}/admin/api/v2${path}`, {
    headers: { Authorization: `Bearer ${token}`, 'Lw-Client': creds.clientId, Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!res.ok) throw new LmsHttpError(res.status, path.split('?')[0])
  return res.json()
}

/** Walk `meta.totalPages`, with a hard page cap so a bad `meta` cannot loop forever. */
async function apiGetAll(creds, path, f, perPage = 50) {
  const out = []
  const sep = path.includes('?') ? '&' : '?'
  for (let page = 1; page <= MAX_PAGES; page++) {
    const body = await apiGet(creds, `${path}${sep}items_per_page=${perPage}&page=${page}`, f)
    const rows = body?.data
    if (!Array.isArray(rows) || rows.length === 0) break
    out.push(...rows)
    const total = body?.meta?.totalPages
    if (!total || page >= total) break
  }
  return out
}

/** Bounded-concurrency map: one progress call per user, kept civil. */
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      for (;;) {
        const i = next++
        if (i >= items.length) return
        out[i] = await fn(items[i])
      }
    }),
  )
  return out
}

// ── shaping ──────────────────────────────────────────────────────────────────

/** `completed_at` is unix SECONDS on this API; tolerate millis and ISO strings too. */
export function toDateKey(v) {
  if (v == null || v === '') return null
  let d
  if (typeof v === 'number') d = new Date(v < 1e12 ? v * 1000 : v)
  else {
    const s = String(v)
    d = /^\d+$/.test(s) ? new Date(Number(s) < 1e12 ? Number(s) * 1000 : Number(s)) : new Date(s)
  }
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10)
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

export function shapeProgress(r, titles) {
  const cid = String(r.course_id ?? '')
  const s = (r.status ?? '').toLowerCase()
  const status = s === 'completed' ? 'completed' : s === 'not_started' ? 'not_started' : 'in_progress'
  // average_score_rate = 0 means "no graded unit", indistinguishable from a real 0: only positive values are grades.
  const score = num(r.average_score_rate)
  return {
    courseId: cid,
    courseTitle: titles.get(cid) || cid || 'Unknown course',
    status,
    progressRate: num(r.progress_rate),
    grade: score !== null && score > 0 ? Math.round(score * 10) / 10 : null,
    completedUnits: num(r.completed_units),
    totalUnits: num(r.total_units),
    timeOnCourse: num(r.time_on_course),
    completedAt: status === 'completed' ? toDateKey(r.completed_at) : null,
  }
}

function userDisplayName(u) {
  return [u.first_name, u.last_name].filter(Boolean).join(' ').trim() || u.username || null
}

// ── entry point ──────────────────────────────────────────────────────────────

/**
 * Every LearnWorlds user with their progress and grade in each course. `fetchImpl` is injectable for tests.
 * A user with no progress 404s on the progress endpoint: that is data (no enrolments), not an outage.
 */
export async function lmsUsersWithProgress(env, fetchImpl = fetch) {
  const creds = resolveLmsCredentials(env)
  if (!creds) return EMPTY_LMS

  const [courses, users] = await Promise.all([
    apiGetAll(creds, '/courses', fetchImpl),
    apiGetAll(creds, '/users', fetchImpl),
  ])
  const titles = new Map()
  for (const c of courses) if (c.id) titles.set(String(c.id), String(c.title ?? c.id))

  const shaped = await mapLimit(users, CONCURRENCY, async (u) => {
    const id = String(u.id ?? '')
    let rows = []
    if (id) {
      try {
        const body = await apiGet(creds, `/users/${encodeURIComponent(id)}/progress`, fetchImpl)
        rows = Array.isArray(body?.data) ? body.data : []
      } catch (err) {
        if (!(err instanceof LmsHttpError && err.status === 404)) throw err
      }
    }
    return {
      id,
      email: u.email ? u.email.trim().toLowerCase() : null,
      name: userDisplayName(u),
      courses: rows.map((r) => shapeProgress(r, titles)),
    }
  })

  return {
    configured: true,
    generatedAt: new Date().toISOString(),
    courses: [...titles.entries()].map(([id, title]) => ({ id, title })).sort((a, b) => a.title.localeCompare(b.title)),
    users: shaped.filter((u) => u.id),
  }
}
