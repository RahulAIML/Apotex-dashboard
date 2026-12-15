// Read-only access to the Apotex data the dashboard shows, for the MCP tools.
//
// The dashboard's own screens fetch these same upstream sources in the browser (src/api/client.ts) and filter them
// in src/lib/analytics.ts. This is the server-side equivalent, so an agent sees the same figures: same upstream
// endpoints, same test/internal account exclusion, same pass threshold. Everything is already normalised to 0-100.
//
// Keep TEST_* and the exercise ids in step with src/lib/analytics.ts and src/api/client.ts (server/mcp/engine.test.js
// pins the behaviour).

export const PASS_THRESHOLD = 70
const UPSTREAM = 'https://serv.aux-rolplay.com/apotex'
const IDS_ASISTENTES = 'id=71&id=111&id=128&id=174&id=175&id=176'
const COACH_MAESTRO_UC_IDS = new Set([174, 175, 176])
const TIMEOUT_MS = 25_000
const CACHE_MS = 90_000

const DEMORP6_ACTIVITIES = [
  { ID_Caso_de_Uso: 470, Caso_de_Uso: 'Arabrixen', Actividad_Nombre: 'Coach Evaluador' },
  { ID_Caso_de_Uso: 471, Caso_de_Uso: 'Apodrolen D', Actividad_Nombre: 'Coach Evaluador' },
  { ID_Caso_de_Uso: 475, Caso_de_Uso: 'Cluminol', Actividad_Nombre: 'Coach Evaluador' },
  { ID_Caso_de_Uso: 476, Caso_de_Uso: 'Divertex', Actividad_Nombre: 'Coach Evaluador' },
  { ID_Caso_de_Uso: 485, Caso_de_Uso: 'Periamid', Actividad_Nombre: 'Coach Evaluador' },
]

const TEST_NAMES = new Set([
  'Andrea', 'Glieb', 'lucio', 'César', 'Arqui', 'Poncho', 'Chavo', 'Don Juan', 'Protos', 'Caligula', 'Calígula',
  'Minako', 'Pedro', 'test', 'Test', 'TEST', 'GLIEB', 'BUSTAMANTE', 'salo', 'Gaby', 'Endir', 'Dany', 'Vic', 'Archie',
  'Troncoso', 'gigi', 'Mario Motta', 'Andrea Campos', 'Glieb 2', 'Oralia', 'Milka', 'guadalupe castro',
  'Glieb Arquímedes Troncoso Bustamante', 'Gaby Morales', 'arqui', 'Gabriela Gonzalez Munguia',
])
const NON_APOTEX_EMAILS = new Set(['guadalupe.cuevas@audioweb.com.mx'])
const TEST_FRAGMENTS = ['mario motta', 'glieb', 'arqui', 'troncos', 'bustama', 'test', 'demo', 'piloto']
const INTERNAL_DOMAINS = ['rolplay.net', 'apotex-rolplay.net', 'rolplay.com']

export function isTestSession(s) {
  const name = (s.Usuario_Nombre ?? '').trim()
  const email = (s.Usuario ?? '').trim().toLowerCase()
  if (TEST_NAMES.has(name) || NON_APOTEX_EMAILS.has(email)) return true
  if (email && !email.includes('@apotex.com')) return true
  if (!email && TEST_FRAGMENTS.some((f) => name.toLowerCase().includes(f))) return true
  return false
}

export const isCoach = (a) => /coach/i.test(`${a?.Actividad_Nombre ?? ''}`)
export const dayOf = (v) => String(v ?? '').slice(0, 10)
const scored = (sims) => sims.filter((s) => s.Calificacion != null && s.Calificacion > 0)
const round = (n) => Math.round(n)
export const avgScore = (sims) => {
  const sc = scored(sims)
  return sc.length ? round(sc.reduce((a, s) => a + s.Calificacion, 0) / sc.length) : 0
}
export const passRate = (sims) => {
  const sc = scored(sims)
  return sc.length ? round((sc.filter((s) => s.Calificacion >= PASS_THRESHOLD).length / sc.length) * 100) : 0
}

export function createEngine({ fetchImpl = fetch, now = Date.now } = {}) {
  let cache = null

  async function getJSON(path) {
    const res = await fetchImpl(`${UPSTREAM}${path}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!res.ok) throw new Error(`upstream ${path.split('?')[0]} failed (${res.status})`)
    return res.json()
  }
  const rows = (v) => (Array.isArray(v) ? v : v?.data ?? [])

  async function load() {
    if (cache && now() - cache.at < CACHE_MS) return cache.data
    const [acts, sims1, sims2, coach, members, admins] = await Promise.allSettled([
      getJSON(`/api/dim_actividades?${IDS_ASISTENTES}`),
      getJSON(`/api/rol_play_sim_extractor?${IDS_ASISTENTES}`),
      getJSON('/bridge/?action=sim.demorp6&ids=470,471,475,476,485'),
      getJSON('/bridge/?action=kpi.coach_scores'),
      getJSON('/api/data/rolplay_apotex_robin/members'),
      getJSON('/api/data/rolplay_apotex_robin/administrators'),
    ])
    // The main session sources are required: a half-empty answer would read as "no activity".
    if (sims1.status === 'rejected') throw sims1.reason
    if (acts.status === 'rejected') throw acts.reason
    const val = (r, d) => (r.status === 'fulfilled' ? r.value : d)
    const scores = new Map()
    const cs = val(coach, null)
    if (cs?.ok) for (const [id, sc] of Object.entries(cs.scores ?? {})) if (Number(sc) > 0) scores.set(Number(id), Math.round(Number(sc)))

    const activities = [...rows(acts.value), ...DEMORP6_ACTIVITIES]
      .filter((a) => !((a.Caso_de_Uso ?? '').toLowerCase().includes('apecs') && (a.Caso_de_Uso ?? '').toLowerCase().includes('periamid')))
    const valid = new Set(activities.map((a) => a.ID_Caso_de_Uso))
    const s1 = rows(sims1.value).map((s) => (COACH_MAESTRO_UC_IDS.has(s.ID_Caso_de_Uso) && !s.Calificacion && scores.has(s.ID_Sim) ? { ...s, Calificacion: scores.get(s.ID_Sim) } : s))
    const s2v = val(sims2, null)
    const s2 = s2v?.ok ? s2v.data ?? [] : []
    const sims = [...s1, ...s2].filter((s) => !isTestSession(s) && valid.has(s.ID_Caso_de_Uso))
    const members_ = rows(val(members, [])).filter((m) => m.mb_email && !INTERNAL_DOMAINS.some((d) => String(m.mb_email).toLowerCase().includes(d)))
    const data = { activities, sims, members: members_, admins: rows(val(admins, [])) }
    cache = { at: now(), data }
    return data
  }

  let extraCache = null
  /** Bridge-only data (assignments, completion, logins, tags, exercise catalogue). A failed source is null, not an error. */
  async function extras() {
    if (extraCache && now() - extraCache.at < CACHE_MS) return extraCache.data
    const [asg, comp, login, tags, acts] = await Promise.allSettled([
      getJSON('/bridge/?action=list.assignments&limit=500'),
      getJSON('/bridge/?action=kpi.completion_rate'),
      getJSON('/bridge/?action=kpi.login_activity'),
      getJSON('/bridge/?action=list.tags'),
      getJSON('/bridge/?action=list.activities'),
    ])
    const ok = (r, pick) => (r.status === 'fulfilled' && r.value?.ok !== false ? pick(r.value) : null)
    const data = {
      assignments: ok(asg, (v) => v.assignments ?? []),
      completion: ok(comp, (v) => v.completion ?? []),
      logins: ok(login, (v) => ({ monthly: v.monthly ?? [], summary: v.summary ?? null })),
      tags: ok(tags, (v) => ({ tag1: v.tag1 ?? [], tag2: v.tag2 ?? [] })),
      exercises: ok(acts, (v) => v.activities ?? []),
    }
    extraCache = { at: now(), data }
    return data
  }

  return { load, extras, passThreshold: PASS_THRESHOLD }
}
