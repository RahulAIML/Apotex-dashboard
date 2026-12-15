// Test doubles: an in-memory stand-in for the mcp_tokens table, a fake response, and sample Apotex data.
export function fakeDb() {
  const rows = []
  const query = async (sql, params = []) => {
    const q = sql.replace(/\s+/g, ' ').trim()
    if (q.startsWith('CREATE TABLE')) return { rows: [] }
    if (q.startsWith('SELECT count(*)')) return { rows: [{ n: rows.filter((r) => !r.revoked_at).length }] }
    if (q.startsWith('SELECT * FROM mcp_tokens ORDER BY')) return { rows: [...rows].sort((a, b) => b.created_at - a.created_at) }
    if (q.startsWith('INSERT INTO mcp_tokens')) {
      const [id, name, hint, hash, owner_email, owner_name] = params
      const r = { id, name, hint, hash, owner_email, owner_name, created_at: new Date(), last_used_at: null, revoked_at: null }
      rows.push(r); return { rows: [r] }
    }
    if (q.startsWith('UPDATE mcp_tokens SET revoked_at')) {
      const r = rows.find((x) => x.id === params[0]); if (!r) return { rows: [] }
      r.revoked_at ??= new Date(); return { rows: [{ id: r.id }] }
    }
    if (q.startsWith('SELECT * FROM mcp_tokens WHERE hash')) return { rows: rows.filter((r) => r.hash === params[0] && !r.revoked_at) }
    if (q.startsWith('UPDATE mcp_tokens SET last_used_at')) { const r = rows.find((x) => x.id === params[0]); if (r) r.last_used_at = new Date(); return { rows: [] } }
    throw new Error(`fakeDb: unhandled SQL: ${q}`)
  }
  return { query, rows }
}

export function fakeRes() {
  const out = { code: 0, headers: {}, body: undefined, ended: false }
  const res = {
    status(c) { out.code = c; return res },
    setHeader(k, v) { out.headers[k] = v },
    json(b) { out.body = b; out.ended = true },
    end() { out.ended = true },
  }
  return { res, out }
}

export const ACTIVITIES = [
  { ID_Caso_de_Uso: 71, Caso_de_Uso: 'Modelo APECS', Actividad_Nombre: 'Simulador DM' },
  { ID_Caso_de_Uso: 174, Caso_de_Uso: 'Periamid', Actividad_Nombre: 'Coach Maestro' },
]
const sim = (o) => ({ Calificacion: 80, Diagnostico_Final: 'ALTO', Fecha_y_Hora: '2026-11-02 10:00:00', ID_Caso_de_Uso: 71, ID_Sim: 1,
  Pregunta_1: 'Q1', Respuesta_1: 'A1', Puntos_1: 8, Retroalimentacion_1: 'Bien', Puntos_Totales: 40, Usuario: 'ana@apotex.com', Usuario_Nombre: 'Ana López', ...o })
export const SIMS = [
  sim({ ID_Sim: 1, Calificacion: 90 }),
  sim({ ID_Sim: 2, Calificacion: 50, Fecha_y_Hora: '2026-11-03 09:00:00' }),
  sim({ ID_Sim: 3, ID_Caso_de_Uso: 174, Calificacion: 0 }),
  sim({ ID_Sim: 4, Usuario: 'bruno@apotex.com', Usuario_Nombre: 'Bruno Díaz', Calificacion: 60 }),
  sim({ ID_Sim: 5, Usuario: 'tester@gmail.com', Usuario_Nombre: 'Someone', Calificacion: 100 }),   // not @apotex.com
  sim({ ID_Sim: 6, Usuario: 'x@apotex.com', Usuario_Nombre: 'Mario Motta', Calificacion: 100 }),   // blocklisted
]
export function fakeUpstream() {
  const calls = []
  const f = async (url) => {
    calls.push(String(url)); const u = String(url)
    const ok = (b) => new Response(JSON.stringify(b), { status: 200 })
    if (u.includes('dim_actividades')) return ok({ data: ACTIVITIES })
    if (u.includes('rol_play_sim_extractor')) return ok(SIMS)
    if (u.includes('sim.demorp6')) return ok({ ok: true, data: [] })
    if (u.includes('kpi.coach_scores')) return ok({ ok: true, scores: { 3: 75 } })
    if (u.includes('/members')) return ok({ data: [{ mb_email: 'ana@apotex.com', mb_name: 'Ana López' }, { mb_email: 'dev@rolplay.net' }] })
    if (u.includes('/administrators')) return ok({ data: [{ rpa_profile_type: 'admin' }, { rpa_profile_type: 'supervisor' }] })
    return new Response('{}', { status: 500 })
  }
  return { f, calls }
}
