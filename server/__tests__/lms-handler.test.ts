import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const lmsUsersWithProgress = vi.fn()
const verifyToken = vi.fn(() => ({ dashboard: 'Apotex' }))
vi.mock('../../auth-server.js', () => ({ verifyToken: (...a: unknown[]) => verifyToken(...(a as [])) }))
vi.mock('../lms-learnworlds', () => ({ lmsUsersWithProgress: (...a: unknown[]) => lmsUsersWithProgress(...a) }))

import handler from '../../api/lms'

function run(method = 'GET', authorization: string | null = 'Bearer good') {
  const headers: Record<string, string> = {}
  let code = 0
  let body: unknown
  const res = {
    status(c: number) { code = c; return res },
    setHeader(n: string, v: string) { headers[n] = v },
    json(b: unknown) { body = b },
  }
  return handler({ method, headers: authorization === null ? {} : { authorization } }, res).then(() => ({ code, body, headers }))
}

beforeEach(() => { lmsUsersWithProgress.mockReset(); verifyToken.mockReset(); verifyToken.mockReturnValue({ dashboard: 'Apotex' }) })
afterEach(() => vi.restoreAllMocks())

describe('GET /api/lms', () => {
  it('returns the data, cached privately for 5 minutes', async () => {
    lmsUsersWithProgress.mockResolvedValue({ configured: true, generatedAt: 'x', courses: [], users: [] })
    const r = await run()
    expect(r.code).toBe(200)
    expect(r.headers['Cache-Control']).toBe('private, max-age=300')
    expect((r.body as { configured: boolean }).configured).toBe(true)
  })

  it('not configured: 200 { configured: false } and NOT cached, so adding the variables takes effect at once', async () => {
    lmsUsersWithProgress.mockResolvedValue({ configured: false, generatedAt: '', courses: [], users: [] })
    const r = await run()
    expect(r.code).toBe(200)
    expect(r.headers['Cache-Control']).toBe('no-store')
  })

  it('an upstream failure is a 502 with a generic message (no upstream detail reaches the browser) and is not cached', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    lmsUsersWithProgress.mockRejectedValue(new Error('LMS GET /users failed (500): client secret abc123'))
    const r = await run()
    expect(r.code).toBe(502)
    expect(JSON.stringify(r.body)).not.toContain('abc123')
    expect(r.headers['Cache-Control']).toBe('no-store')
  })

  it('no token, a malformed header or an invalid token: 401, and LearnWorlds is never called', async () => {
    expect((await run('GET', null)).code).toBe(401)
    expect((await run('GET', 'Basic abc')).code).toBe(401)
    verifyToken.mockReturnValue(null as never)
    expect((await run('GET', 'Bearer bad')).code).toBe(401)
    expect(lmsUsersWithProgress).not.toHaveBeenCalled()
  })

  it.each(['POST', 'PUT', 'DELETE'])('%s is refused with 405 and never reaches LearnWorlds', async method => {
    const r = await run(method)
    expect(r.code).toBe(405)
    expect(r.headers.Allow).toBe('GET')
    expect(lmsUsersWithProgress).not.toHaveBeenCalled()
  })
})
