import { verifyToken } from '../auth-server.js'
import { lmsUsersWithProgress } from '../server/lms-learnworlds.js'

/**
 * GET /api/lms — LearnWorlds course progress and grades per user, for the dashboard's Learning page.
 *
 * Same protection as the other data routes (api/proxy.js): a token issued by THIS dashboard is required, because the
 * answer carries names, emails and grades. The LearnWorlds credentials (LMS_API_URL, LMS_CLIENT_ID, LMS_CLIENT_SECRET
 * or LMS_ACCESS_TOKEN) are read here from the server environment; the browser never sees them. Not configured: 200
 * with { configured: false } so the page can say so instead of failing.
 *
 * The aggregation makes one LearnWorlds call per user, so a good answer is cached for 5 minutes. It is cached
 * `private`: the response is behind a login, and a shared cache must not hand it to someone without one.
 */
export const config = { maxDuration: 60 }

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ message: 'Method not allowed' })
  }

  const authHeader = req.headers.authorization
  if (!authHeader || !authHeader.startsWith('Bearer ') || !verifyToken(authHeader.slice(7))) {
    return res.status(401).json({ message: 'Unauthorized' })
  }

  try {
    const payload = await lmsUsersWithProgress(process.env)
    // Only cache a real answer; an unconfigured response must show up the moment the variables are added.
    res.setHeader('Cache-Control', payload.configured ? 'private, max-age=300' : 'no-store')
    return res.status(200).json(payload)
  } catch (err) {
    // Detail stays in the server log: upstream errors can carry account details.
    console.error('[api/lms]', err instanceof Error ? err.message : err)
    res.setHeader('Cache-Control', 'no-store')
    return res.status(502).json({ message: 'The LearnWorlds data could not be loaded right now.' })
  }
}
