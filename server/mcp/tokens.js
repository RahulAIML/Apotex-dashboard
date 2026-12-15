// MCP access tokens for the Apotex dashboard (agent access, e.g. Grok Bot).
//
//   - The raw token is shown ONCE at creation. Only its SHA-256 is stored, so a leaked
//     table cannot be replayed. A raw token is never logged.
//   - A token reads the Apotex dashboard data and nothing else. It is bound to the admin who created it.
//   - Revoking is immediate: every request checks the table.
//   - Stored in Postgres (the same database as the dashboard logins): Vercel functions have no writable disk.
//   - Prefix "apx_" so a leaked string is recognisable and greppable.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

export const PREFIX = 'apx_'
export const MAX_TOKENS = 50
const MAX_RAW_LENGTH = 200

export const sha = (s) => createHash('sha256').update(String(s)).digest('hex')

const view = (r) => ({
  id: r.id, name: r.name, hint: r.hint,
  ownerEmail: r.owner_email, ownerName: r.owner_name,
  createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at,
  lastUsedAt: r.last_used_at ? new Date(r.last_used_at).toISOString() : null,
  revokedAt: r.revoked_at ? new Date(r.revoked_at).toISOString() : null,
})

export class McpTokenStore {
  /** @param {{ query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> }} db a pg Pool, or anything with query() */
  constructor(db) {
    if (!db?.query) throw new Error('McpTokenStore requires a database.')
    this.db = db
    this.ready = null
  }

  /** Creates the table once per process. */
  ensure() {
    this.ready ??= this.db.query(`
      CREATE TABLE IF NOT EXISTS mcp_tokens (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        hint TEXT NOT NULL,
        hash TEXT NOT NULL UNIQUE,
        owner_email TEXT NOT NULL,
        owner_name TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        last_used_at TIMESTAMPTZ,
        revoked_at TIMESTAMPTZ
      )`).catch((err) => { this.ready = null; throw err })
    return this.ready
  }

  async list() {
    await this.ensure()
    const { rows } = await this.db.query('SELECT * FROM mcp_tokens ORDER BY created_at DESC')
    return rows.map(view)
  }

  /** Returns { token, record }. The raw token exists only in this return value. */
  async create({ name, user }) {
    if (!user?.email) throw new Error('A token needs an owner.')
    await this.ensure()
    const active = await this.db.query('SELECT count(*)::int AS n FROM mcp_tokens WHERE revoked_at IS NULL')
    if (active.rows[0].n >= MAX_TOKENS) throw Object.assign(new Error('Too many active tokens'), { code: 'too_many' })
    const label = String(name || '').trim().slice(0, 80) || 'Agente'
    const token = PREFIX + randomBytes(32).toString('base64url')
    const id = randomBytes(8).toString('hex')
    const hint = `${token.slice(0, PREFIX.length + 4)}…${token.slice(-4)}`
    const { rows } = await this.db.query(
      `INSERT INTO mcp_tokens (id, name, hint, hash, owner_email, owner_name)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [id, label, hint, sha(token), String(user.email).toLowerCase(), user.name || user.email],
    )
    return { token, record: view(rows[0]) }
  }

  async revoke(id) {
    await this.ensure()
    const { rows } = await this.db.query(
      'UPDATE mcp_tokens SET revoked_at = COALESCE(revoked_at, now()) WHERE id = $1 RETURNING id', [String(id)])
    return rows.length > 0
  }

  /** Active record for a presented token, or null. The hash is looked up, then compared timing-safe. */
  async find(raw) {
    if (typeof raw !== 'string' || !raw.startsWith(PREFIX) || raw.length > MAX_RAW_LENGTH) return null
    await this.ensure()
    const hash = sha(raw)
    const { rows } = await this.db.query('SELECT * FROM mcp_tokens WHERE hash = $1 AND revoked_at IS NULL', [hash])
    const r = rows[0]
    if (!r) return null
    const a = Buffer.from(hash, 'hex'), b = Buffer.from(String(r.hash), 'hex')
    return a.length === b.length && timingSafeEqual(a, b) ? view(r) : null
  }

  /** Record last use, at most once a minute, never failing the request. */
  async touch(id) {
    try {
      await this.db.query(
        `UPDATE mcp_tokens SET last_used_at = now()
         WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')`, [id])
    } catch { /* best effort */ }
  }
}
