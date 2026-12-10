import { describe, it, expect, beforeEach } from 'vitest'
import { lmsUsersWithProgress, resolveLmsCredentials, shapeProgress, toDateKey, EMPTY_LMS } from '../lms-learnworlds.js'

const ENV = { LMS_API_URL: 'https://academiaapotex.learnworlds.com/admin/api/', LMS_CLIENT_ID: 'cid', LMS_CLIENT_SECRET: 'sec' }

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

/** A fake LearnWorlds school. Records every call. */
function school(opts: { users?: object[]; courses?: object[]; progress?: Record<string, object[] | 404>; pageSize?: number } = {}) {
  const calls: { url: string; headers: Record<string, string> }[] = []
  const courses = opts.courses ?? [{ id: 'c1', title: 'Producto A' }, { id: 'c2', title: 'Producto B' }]
  const users = opts.users ?? [
    { id: 'u1', email: 'Ana.Lopez@Apotex.com', first_name: 'Ana', last_name: 'López' },
    { id: 'u2', email: 'luis@apotex.com', username: 'luis' },
    { id: 'u3', email: 'sin.cursos@apotex.com' },
  ]
  const progress = opts.progress ?? {
    u1: [
      { course_id: 'c1', status: 'completed', progress_rate: 100, average_score_rate: 92.34, completed_units: 5, total_units: 5, time_on_course: 600, completed_at: 1_760_000_000 },
      { course_id: 'c2', status: 'not_completed', progress_rate: 40, average_score_rate: 0, completed_units: 2, total_units: 5, completed_at: null },
    ],
    u2: [{ course_id: 'c1', status: 'not_started', progress_rate: 0, average_score_rate: 0 }],
    u3: 404,
  }
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)) })
    if (url.endsWith('/oauth2/access_token')) return json({ access_token: 'tok', expires_in: 3600 })
    const page = Number(new URL(url).searchParams.get('page') ?? 1)
    const size = opts.pageSize ?? 100
    const slice = (rows: object[]) => json({ data: rows.slice((page - 1) * size, page * size), meta: { page, totalPages: Math.ceil(rows.length / size) } })
    if (url.includes('/admin/api/v2/courses')) return slice(courses)
    if (url.includes('/admin/api/v2/users?')) return slice(users)
    const m = url.match(/\/users\/([^/]+)\/progress/)
    if (m) {
      const p = progress[m[1]]
      return p === 404 || p === undefined ? json({ error: 'not found' }, 404) : json({ data: p })
    }
    return json({}, 500)
  }) as typeof fetch
  return { f, calls }
}

beforeEach(() => { /* token cache is per origin+client; tests use fresh clients where it matters */ })

describe('resolveLmsCredentials', () => {
  it('reads LMS_* and reduces the URL to its origin (a pasted /admin/api/ must not double up)', () => {
    expect(resolveLmsCredentials(ENV)).toMatchObject({ origin: 'https://academiaapotex.learnworlds.com', clientId: 'cid', clientSecret: 'sec' })
    expect(resolveLmsCredentials({ ...ENV, LMS_API_URL: 'academiaapotex.learnworlds.com' })?.origin).toBe('https://academiaapotex.learnworlds.com')
  })
  it('accepts LMS_APOTEX_* (the names the self-service dashboard uses), which win over LMS_*', () => {
    const c = resolveLmsCredentials({ ...ENV, LMS_APOTEX_CLIENT_ID: 'apotex-id' })
    expect(c?.clientId).toBe('apotex-id')
  })
  it('a static access token alone is enough', () => {
    expect(resolveLmsCredentials({ LMS_API_URL: 'https://x.learnworlds.com', LMS_ACCESS_TOKEN: 't' })).toMatchObject({ accessToken: 't' })
  })
  it.each([
    [{}],
    [{ LMS_API_URL: 'https://x.learnworlds.com' }],
    [{ LMS_API_URL: 'https://x.learnworlds.com', LMS_CLIENT_ID: 'only-id' }],
    [{ LMS_CLIENT_ID: 'a', LMS_CLIENT_SECRET: 'b' }],
    [{ LMS_API_URL: 'http://[bad', LMS_CLIENT_ID: 'a', LMS_CLIENT_SECRET: 'b' }],
    [{ LMS_API_URL: '  ', LMS_CLIENT_ID: 'a', LMS_CLIENT_SECRET: 'b' }],
  ])('returns null when not fully configured: %j', env => {
    expect(resolveLmsCredentials(env)).toBeNull()
  })
})

describe('lmsUsersWithProgress', () => {
  it('not configured: the empty payload, with no network call', async () => {
    const { f, calls } = school()
    expect(await lmsUsersWithProgress({}, f)).toEqual(EMPTY_LMS)
    expect(calls).toHaveLength(0)
  })

  it('exchanges the token with the Lw-Client header, then calls the API with Bearer + Lw-Client', async () => {
    const { f, calls } = school()
    await lmsUsersWithProgress({ ...ENV, LMS_CLIENT_ID: 'cid-exchange' }, f)
    const tokenCall = calls.find(c => c.url.endsWith('/oauth2/access_token'))!
    expect(tokenCall.headers['Lw-Client']).toBe('cid-exchange')
    const apiCall = calls.find(c => c.url.includes('/admin/api/v2/courses'))!
    expect(apiCall.headers.Authorization).toBe('Bearer tok')
    expect(apiCall.headers['Lw-Client']).toBe('cid-exchange')
    expect(calls.filter(c => c.url.endsWith('/oauth2/access_token'))).toHaveLength(1)   // one exchange for the whole run
  })

  it('a static token skips the exchange', async () => {
    const { f, calls } = school()
    await lmsUsersWithProgress({ LMS_API_URL: 'https://x.learnworlds.com', LMS_ACCESS_TOKEN: 'static' }, f)
    expect(calls.some(c => c.url.endsWith('/oauth2/access_token'))).toBe(false)
    expect(calls[0].headers.Authorization).toBe('Bearer static')
  })

  it('returns every user with progress and grade per course, emails lowercased', async () => {
    const { f } = school()
    const out = await lmsUsersWithProgress({ ...ENV, LMS_CLIENT_ID: 'cid-shape' }, f)
    expect(out.configured).toBe(true)
    expect(out.courses).toEqual([{ id: 'c1', title: 'Producto A' }, { id: 'c2', title: 'Producto B' }])
    const ana = out.users.find(u => u.id === 'u1')!
    expect(ana).toMatchObject({ email: 'ana.lopez@apotex.com', name: 'Ana López' })
    expect(ana.courses).toEqual([
      { courseId: 'c1', courseTitle: 'Producto A', status: 'completed', progressRate: 100, grade: 92.3, completedUnits: 5, totalUnits: 5, timeOnCourse: 600, completedAt: '2025-10-09' },
      { courseId: 'c2', courseTitle: 'Producto B', status: 'in_progress', progressRate: 40, grade: null, completedUnits: 2, totalUnits: 5, timeOnCourse: null, completedAt: null },
    ])
  })

  it('a user whose progress endpoint 404s is listed with no courses, not an error; a name falls back to username', async () => {
    const { f } = school()
    const out = await lmsUsersWithProgress({ ...ENV, LMS_CLIENT_ID: 'cid-404' }, f)
    expect(out.users.find(u => u.id === 'u3')).toMatchObject({ email: 'sin.cursos@apotex.com', name: null, courses: [] })
    expect(out.users.find(u => u.id === 'u2')?.name).toBe('luis')
  })

  it('walks every page of users and courses', async () => {
    const many = Array.from({ length: 7 }, (_, i) => ({ id: `m${i}`, email: `m${i}@apotex.com` }))
    const { f } = school({ users: many, pageSize: 3, progress: {} })
    const out = await lmsUsersWithProgress({ ...ENV, LMS_CLIENT_ID: 'cid-pages' }, f)
    expect(out.users.map(u => u.id)).toEqual(many.map(u => u.id))   // all 7, in order, over 3 pages
  })

  it('a real upstream failure (not a 404) is raised so the function answers 502, not partial data', async () => {
    const { f } = school()
    const broken = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/users/u1/progress')) return json({ error: 'boom' }, 500)
      return f(input, init)
    }) as typeof fetch
    await expect(lmsUsersWithProgress({ ...ENV, LMS_CLIENT_ID: 'cid-500' }, broken)).rejects.toThrow(/failed \(500\)/)
  })

  it('a failed token exchange is raised, without the response body in the message', async () => {
    const f = (async () => json({ secret: 'leak-me' }, 401)) as typeof fetch
    await expect(lmsUsersWithProgress({ ...ENV, LMS_CLIENT_ID: 'cid-401' }, f)).rejects.toThrow(/token exchange failed \(401\)$/)
  })
})

describe('shaping', () => {
  const titles = new Map([['c1', 'Producto A']])
  it('maps the three LearnWorlds statuses', () => {
    expect(shapeProgress({ course_id: 'c1', status: 'completed' }, titles).status).toBe('completed')
    expect(shapeProgress({ course_id: 'c1', status: 'not_started' }, titles).status).toBe('not_started')
    expect(shapeProgress({ course_id: 'c1', status: 'not_completed' }, titles).status).toBe('in_progress')
    expect(shapeProgress({ course_id: 'c1' }, titles).status).toBe('in_progress')
  })
  it('a grade of 0 means "no graded unit", not a failing grade', () => {
    expect(shapeProgress({ course_id: 'c1', average_score_rate: 0 }, titles).grade).toBeNull()
    expect(shapeProgress({ course_id: 'c1', average_score_rate: 55.55 }, titles).grade).toBe(55.6)
    expect(shapeProgress({ course_id: 'c1', average_score_rate: undefined }, titles).grade).toBeNull()
  })
  it('only a completed course carries a completion date', () => {
    expect(shapeProgress({ course_id: 'c1', status: 'not_completed', completed_at: 1_760_000_000 }, titles).completedAt).toBeNull()
  })
  it('an unknown course id falls back to the id as its title', () => {
    expect(shapeProgress({ course_id: 'zzz' }, titles).courseTitle).toBe('zzz')
  })
  it('toDateKey accepts unix seconds, millis and ISO, and rejects junk', () => {
    expect(toDateKey(1_760_000_000)).toBe('2025-10-09')
    expect(toDateKey(1_760_000_000_000)).toBe('2025-10-09')
    expect(toDateKey('2025-10-09T12:00:00Z')).toBe('2025-10-09')
    expect(toDateKey('1760000000')).toBe('2025-10-09')
    for (const bad of [null, undefined, '', 'not a date']) expect(toDateKey(bad)).toBeNull()
  })
})
