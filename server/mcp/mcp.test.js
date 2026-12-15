import { describe, it, expect, vi } from 'vitest'
import { McpTokenStore, PREFIX, sha } from './tokens.js'
import { createEngine, isTestSession } from './engine.js'
import { buildMcpTools, ToolInputError } from './tools.js'
import { createMcpHandler, RATE_LIMIT_PER_MIN } from './handler.js'
import { createTokenAdmin } from './admin.js'
import { fakeDb, fakeRes, fakeUpstream, SIMS } from './testHarness.js'

const user = { email: 'Admin@Rolplay.ca', name: 'Admin' }
const quiet = { log() {}, warn() {} }
const rpc = (method, params, id = 1) => ({ jsonrpc: '2.0', id, method, params })

async function setup() {
  const db = fakeDb(); const store = new McpTokenStore(db)
  const up = fakeUpstream(); const engine = createEngine({ fetchImpl: up.f })
  const { token } = await store.create({ name: 'Grok', user })
  const handler = createMcpHandler({ store, engine, logger: quiet })
  const call = async (body, auth = `Bearer ${token}`, method = 'POST') => {
    const { res, out } = fakeRes(); await handler({ method, headers: auth ? { authorization: auth } : {}, body }, res); return out
  }
  const tool = async (name, args) => JSON.parse((await call(rpc('tools/call', { name, arguments: args }))).body.result.content[0].text)
  return { db, store, engine, token, handler, call, tool, up }
}

describe('token store', () => {
  it('stores only the SHA-256, shows the raw token once, with the apx_ prefix', async () => {
    const db = fakeDb(); const store = new McpTokenStore(db)
    const { token, record } = await store.create({ name: 'Grok', user })
    expect(token.startsWith(PREFIX)).toBe(true)
    expect(JSON.stringify(db.rows)).not.toContain(token)
    expect(db.rows[0].hash).toBe(sha(token))
    expect(record.ownerEmail).toBe('admin@rolplay.ca')
    expect(JSON.stringify(await store.list())).not.toContain(token)
  })
  it('find: valid token yes; wrong prefix, junk, huge and unknown no; revoked is refused at once', async () => {
    const store = new McpTokenStore(fakeDb()); const { token, record } = await store.create({ user })
    expect((await store.find(token)).id).toBe(record.id)
    for (const bad of ['', 'arm_' + 'x'.repeat(40), PREFIX + 'nope', PREFIX + 'x'.repeat(500), null, 42]) expect(await store.find(bad)).toBeNull()
    expect(await store.revoke(record.id)).toBe(true)
    expect(await store.find(token)).toBeNull()
    expect(await store.revoke('missing')).toBe(false)
  })
  it('needs an owner and caps active tokens', async () => {
    const store = new McpTokenStore(fakeDb())
    await expect(store.create({ user: {} })).rejects.toThrow(/owner/)
    for (let i = 0; i < 50; i += 1) await store.create({ user })
    await expect(store.create({ user })).rejects.toMatchObject({ code: 'too_many' })
  })
})

describe('engine', () => {
  it('drops test accounts and non-@apotex.com sessions, keeps real ones', () => {
    expect(SIMS.filter((s) => !isTestSession(s)).map((s) => s.ID_Sim)).toEqual([1, 2, 3, 4])
  })
  it('fills in the real Coach Maestro score from the bridge and caches for a while', async () => {
    const up = fakeUpstream(); let t = 0; const e = createEngine({ fetchImpl: up.f, now: () => t })
    const d = await e.load()
    expect(d.sims.find((s) => s.ID_Sim === 3).Calificacion).toBe(75)
    expect(d.members.map((m) => m.mb_email)).toEqual(['ana@apotex.com', 'bruno@apotex.com'])
    const n = up.calls.length; await e.load(); expect(up.calls.length).toBe(n)
    t = 200_000; await e.load(); expect(up.calls.length).toBeGreaterThan(n)
  })
  it('a failed main source raises instead of looking like "no activity"', async () => {
    const e = createEngine({ fetchImpl: async (u) => (String(u).includes('rol_play_sim_extractor') ? new Response('', { status: 500 }) : fakeUpstream().f(u)) })
    await expect(e.load()).rejects.toThrow(/failed \(500\)/)
  })
})

describe('tools', () => {
  it('fails closed without an engine', () => { expect(() => buildMcpTools({})).toThrow(/engine/) })
  it('overview matches the dashboard rules (test accounts out, unscored left out of averages)', async () => {
    const { tool } = await setup()
    const o = await tool('get_overview', {})
    expect(o).toMatchObject({ sessions: 4, scored_sessions: 4, active_advisors: 2, avg_score: 69, pass_rate_pct: 50, best_score: 90, worst_score: 50 })
  })
  it('splits coach and simulator, and honours the date range', async () => {
    const { tool } = await setup()
    expect((await tool('get_overview', { kind: 'coach' })).sessions).toBe(1)
    expect((await tool('get_overview', { from: '2026-11-03', to: '2026-11-03' })).sessions).toBe(1)
  })
  it('ranking top/bottom, sessions and one session with its rounds', async () => {
    const { tool } = await setup()
    expect((await tool('get_ranking', {})).rows[0]).toMatchObject({ email: 'ana@apotex.com' })
    expect((await tool('get_ranking', { order: 'bottom' })).rows[0]).toMatchObject({ email: 'bruno@apotex.com', avg_score: 60 })
    const l = await tool('list_sessions', { search: 'bruno' }); expect(l.total).toBe(1)
    const s = await tool('get_session', { session_id: 4 }); expect(s.rounds[0]).toMatchObject({ question: 'Q1', answer: 'A1' })
  })
  it('a hostile argument (sql, client_id, tenant) is rejected, not ignored', async () => {
    const { call } = await setup()
    for (const arg of ['sql', 'client_id', 'tenant', 'table']) {
      const r = (await call(rpc('tools/call', { name: 'get_overview', arguments: { [arg]: "1; DROP TABLE users" } }))).body.result
      expect(r.isError).toBe(true); expect(r.content[0].text).toMatch(/Unknown argument/)
    }
    const bad = (await call(rpc('tools/call', { name: 'get_overview', arguments: { from: '2026-02-31' } }))).body.result
    expect(bad.isError).toBe(true)
  })
  it('get_learning_progress: not connected, and connected (joined to sessions by email)', async () => {
    const e = createEngine({ fetchImpl: fakeUpstream().f })
    const off = buildMcpTools({ engine: e, lms: async () => ({ configured: false }) })
    expect((await off.run('get_learning_progress', {})).configured).toBe(false)
    const on = buildMcpTools({ engine: e, lms: async () => ({ configured: true, users: [{ id: 'u', email: 'ana@apotex.com', name: 'Ana', courses: [{ courseTitle: 'A', status: 'completed', progressRate: 100, grade: 90 }] }] }) })
    const r = await on.run('get_learning_progress', {})
    expect(r.rows[0]).toMatchObject({ courses_completed: 1, avg_grade: 90, roleplay_sessions: 3 })
  })
  it('no tool is writable', () => {
    const t = buildMcpTools({ engine: createEngine({ fetchImpl: fakeUpstream().f }) })
    expect(t.declarations.every((d) => d.annotations.readOnlyHint && d.inputSchema.additionalProperties === false)).toBe(true)
    expect(t.names.join()).not.toMatch(/sql|query|delete|write|update/)
  })
})

describe('platform coverage tools', () => {
  it('the platform guide explains the platform, per topic and all, and mentions every tool', async () => {
    const { tool } = await setup()
    const all = await tool('get_platform_guide', {})
    expect(Object.keys(all)).toEqual(expect.arrayContaining(['overview', 'pages', 'data_model', 'metrics', 'organization', 'learning', 'connector']))
    expect(JSON.stringify(all)).toContain('get_member_profile')
    expect(Object.keys(await tool('get_platform_guide', { topic: 'metrics' }))).toEqual(['metrics'])
  })
  it('distribution, rounds, feedback, organization, business lines', async () => {
    const { tool } = await setup()
    const dist = await tool('get_score_distribution', {}); expect(dist).toMatchObject({ scored_sessions: 4, passed: 2, failed: 2 }); expect(dist.bands).toHaveLength(10)
    expect((await tool('get_round_stats', {})).rows[0]).toMatchObject({ round: 1, rounds_scored: 4 })
    expect((await tool('get_feedback_highlights', { limit: 1 })).returned).toBe(1)
    const org = await tool('get_organization', {}); expect(org.counts_by_type).toMatchObject({ admin: 1, supervisor: 1 }); expect(org.rows.find((r) => r.id === 7).members_managed).toBe(2)
    expect((await tool('get_business_lines', {})).rows.map((r) => r.group).sort()).toEqual(['Cardio', 'Neuro'])
  })
  it('member profile joins record, results, assignments; unknown email is a clean error', async () => {
    const { tool, call } = await setup()
    const p = await tool('get_member_profile', { email: 'ANA@apotex.com' })
    expect(p.member.name).toBe('Ana López'); expect(p.simulator.sessions).toBe(2); expect(p.coach.sessions).toBe(1)
    expect(p.assignments[0]).toMatchObject({ status: 'completed', score: 90 }); expect(p.learnworlds).toEqual({ configured: false })
    const r = (await call(rpc('tools/call', { name: 'get_member_profile', arguments: { email: 'nobody@apotex.com' } }))).body.result
    expect(r.isError).toBe(true)
  })
  it('bridge-backed tools return data, and say "unavailable" instead of failing when the bridge is down', async () => {
    const { tool } = await setup()
    expect((await tool('list_assignments', { status: 'pending' })).rows).toHaveLength(1)
    expect((await tool('get_completion_rates', {})).rows[0].completion_pct).toBe(50)
    expect((await tool('get_login_activity', {})).summary).toEqual({ c: 10, u: 4 })
    expect((await tool('list_tags', {})).tag1[0].name).toBe('Norte')
    expect((await tool('list_exercises', {})).rows[0].active).toBe(true)
    const down = buildMcpTools({ engine: createEngine({ fetchImpl: async (u) => (String(u).includes('action=') && !String(u).includes('sim.demorp6') && !String(u).includes('coach_scores') ? new Response('', { status: 500 }) : fakeUpstream().f(u)) }) })
    expect((await down.run('list_assignments', {})).available).toBe(false)
  })
  it('course catalog counts enrolments and grades', async () => {
    const t = buildMcpTools({ engine: createEngine({ fetchImpl: fakeUpstream().f }), lms: async () => ({ configured: true, courses: [{ id: 'c1', title: 'A' }], users: [{ email: 'a@x', courses: [{ courseId: 'c1', status: 'completed', grade: 80 }, ] }, { email: 'b@x', courses: [{ courseId: 'c1', status: 'in_progress', grade: null }] }] }) })
    expect((await t.run('get_course_catalog', {})).rows[0]).toMatchObject({ enrolled: 2, completed: 1, avg_grade: 80 })
  })
})

describe('handler', () => {
  it('401 without a valid token (and a challenge header), nothing leaks', async () => {
    const { call } = await setup()
    for (const a of [null, 'Bearer apx_wrong', 'Bearer ', 'Basic abc']) { const r = await call(rpc('tools/list'), a); expect(r.code).toBe(401) }
  })
  it('a revoked token stops working immediately', async () => {
    const { call, store, token } = await setup()
    expect((await call(rpc('tools/list'))).code).toBe(200)
    await store.revoke((await store.find(token)).id)
    expect((await call(rpc('tools/list'))).code).toBe(401)
  })
  it('initialize, tools/list, ping, unknown method, notification (204), batch', async () => {
    const { call } = await setup()
    const init = (await call(rpc('initialize', { protocolVersion: '2025-03-26' }))).body.result
    expect(init.protocolVersion).toBe('2025-03-26'); expect(init.instructions).toMatch(/Apotex/); expect(init.instructions).not.toMatch(/Armstrong/i)
    expect((await call(rpc('tools/list'))).body.result.tools.length).toBeGreaterThan(5)
    expect((await call(rpc('nope'))).body.error.code).toBe(-32601)
    const note = await call({ jsonrpc: '2.0', method: 'notifications/initialized' }); expect(note.code).toBe(204)
    const batch = await call([rpc('ping', {}, 1), rpc('ping', {}, 2)]); expect(batch.body).toHaveLength(2)
    expect((await call([])).code).toBe(400)
  })
  it('rate limit: 60 a minute per token, then 429', async () => {
    const { call } = await setup()
    for (let i = 0; i < RATE_LIMIT_PER_MIN; i += 1) expect((await call(rpc('ping'))).code).toBe(200)
    const r = await call(rpc('ping')); expect(r.code).toBe(429); expect(r.headers['Retry-After']).toBe('60')
  })
  it('503 without the engine, and an upstream failure never leaks its text', async () => {
    const { res, out } = fakeRes()
    await createMcpHandler({ store: new McpTokenStore(fakeDb()), engine: null, logger: quiet })({ method: 'POST', headers: {}, body: rpc('ping') }, res)
    expect(out.code).toBe(503)
    const store = new McpTokenStore(fakeDb()); const { token } = await store.create({ user })
    const broken = createEngine({ fetchImpl: async () => new Response('SECRET sql detail', { status: 500 }) })
    const r = fakeRes()
    await createMcpHandler({ store, engine: broken, logger: quiet })({ method: 'POST', headers: { authorization: `Bearer ${token}` }, body: rpc('tools/call', { name: 'get_overview', arguments: {} }) }, r.res)
    expect(JSON.stringify(r.out.body)).not.toContain('SECRET'); expect(r.out.body.result.isError).toBe(true)
  })
  it('CORS preflight and non-POST', async () => {
    const { call } = await setup()
    expect((await call(undefined, null, 'OPTIONS')).code).toBe(204)
    const g = await call(undefined, null, 'GET'); expect(g.code).toBe(405)
  })
})

describe('token admin endpoint', () => {
  const mk = (role) => {
    const store = new McpTokenStore(fakeDb())
    const handler = createTokenAdmin({ store, verify: (t) => (t === 'good' ? { email: 'a@x.com' } : null), findUser: async () => (role ? { email: 'a@x.com', full_name: 'A', role } : null) })
    const run = async (method, o = {}) => { const { res, out } = fakeRes(); await handler({ method, headers: { authorization: o.auth ?? 'Bearer good' }, body: o.body, query: o.query }, res); return out }
    return { run }
  }
  it('401 without a dashboard login, 403 for a non-admin', async () => {
    expect((await mk('admin').run('GET', { auth: 'Bearer bad' })).code).toBe(401)
    expect((await mk('user').run('GET')).code).toBe(403)
    expect((await mk(null).run('POST', { body: { name: 'x' } })).code).toBe(403)
  })
  it('an admin creates (raw token returned once), lists (never the raw token) and revokes', async () => {
    const { run } = mk('admin')
    const made = await run('POST', { body: { name: 'Grok' } })
    expect(made.code).toBe(201); expect(made.body.token.startsWith(PREFIX)).toBe(true)
    const list = await run('GET'); expect(JSON.stringify(list.body)).not.toContain(made.body.token); expect(list.body.tokens).toHaveLength(1)
    expect((await run('DELETE', { query: { id: made.body.record.id } })).code).toBe(200)
    expect((await run('DELETE', { query: { id: 'nope' } })).code).toBe(404)
    expect((await run('DELETE')).code).toBe(400)
  })
})

describe('Settings guide', () => {
  it('lists exactly the tools the server exposes', async () => {
    const { readFileSync } = await import('node:fs')
    const src = readFileSync(new URL('../../src/utils/mcpTools.ts', import.meta.url), 'utf8')
    const listed = [...src.matchAll(/'([a-z_]+)'/g)].map((m) => m[1])
    expect(listed.sort()).toEqual(buildMcpTools({ engine: createEngine({ fetchImpl: fakeUpstream().f }) }).names.sort())
  })
})
