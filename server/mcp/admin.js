// /api/admin/mcp-tokens: list, create and revoke MCP tokens. Admin dashboard login required (JWT role "admin").
import { verifyToken, findUserByEmail } from '../../auth-server.js'

export function createTokenAdmin({ store, verify = verifyToken, findUser = findUserByEmail }) {
  return async function tokenAdmin(req, res) {
    res.setHeader('Cache-Control', 'no-store')
    const h = req.headers.authorization || ''
    const claims = h.startsWith('Bearer ') ? verify(h.slice(7)) : null
    if (!claims) return res.status(401).json({ message: 'Unauthorized' })
    try {
      // The login token carries no role, so it is read from the account (and must still be active).
      const user = await findUser(claims.email)
      if (!user || user.role !== 'admin') return res.status(403).json({ message: 'Administrator access required' })

      if (req.method === 'GET') return res.status(200).json({ tokens: await store.list() })
      if (req.method === 'POST') {
        const { token, record } = await store.create({ name: req.body?.name, user: { email: user.email, name: user.full_name } })
        return res.status(201).json({ token, record })
      }
      if (req.method === 'DELETE') {
        const id = String(req.query?.id ?? req.body?.id ?? '')
        if (!id) return res.status(400).json({ message: 'Missing token id' })
        return (await store.revoke(id)) ? res.status(200).json({ ok: true }) : res.status(404).json({ message: 'Token not found' })
      }
      res.setHeader('Allow', 'GET, POST, DELETE')
      return res.status(405).json({ message: 'Method not allowed' })
    } catch (err) {
      if (err?.code === 'too_many') return res.status(409).json({ message: 'Too many active tokens: revoke one first.' })
      console.error('[mcp-tokens]', err?.message || err)
      return res.status(503).json({ message: 'Token storage is not available.' })
    }
  }
}
