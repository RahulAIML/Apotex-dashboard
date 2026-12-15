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
    if (u.includes('/members')) return ok({ data: [{ mb_email: 'ana@apotex.com', mb_fullname: 'Ana López', mb_admin: 7, mb_line: 'Cardio', mb_city: 'CDMX', mb_designation: 'DM' }, { mb_email: 'bruno@apotex.com', mb_fullname: 'Bruno Díaz', mb_admin: 7, mb_line: 'Neuro' }, { mb_email: 'dev@rolplay.net' }] })
    if (u.includes('/administrators')) return ok({ data: [{ rpa_id: 7, rpa_full_name: 'Sofía Gerente', rpa_email: 's@apotex.com', rpa_profile_type: 'supervisor', rpa_parent: 1 }, { rpa_id: 1, rpa_full_name: 'Admin', rpa_email: 'a@apotex.com', rpa_profile_type: 'admin', rpa_parent: 0 }] })
    if (u.includes('list.assignments')) return ok({ ok: true, assignments: [{ mb_fullname: 'Ana López', mb_email: 'ana@apotex.com', simv_title: 'APECS', simv_type: 'sim', status: 'completed', score: 90 }, { mb_fullname: 'Bruno Díaz', mb_email: 'bruno@apotex.com', simv_title: 'APECS', simv_type: 'sim', status: 'pending', score: null }] })
    if (u.includes('kpi.completion_rate')) return ok({ ok: true, completion: [{ activity_name: 'APECS', activity_type: 'sim', assigned: 2, completed: 1, not_started: 1, completion_pct: 50 }] })
    if (u.includes('kpi.login_activity')) return ok({ ok: true, monthly: [{ month: '2026-11', logins: 10, unique_users: 4, user_type: 'member' }], summary: { c: 10, u: 4 } })
    if (u.includes('list.tags')) return ok({ ok: true, tag1: [{ id: 1, name: 'Norte', description: '', member_count: 3 }], tag2: [] })
    if (u.includes('list.activities')) return ok({ ok: true, activities: [{ simv_id: 1, simv_title: 'APECS', simv_desc: 'd', simv_type: 'sim', simv_main_activity: 'x', simv_status: 1, simv_datetime: '2026-01-01', total_sessions: 3, assigned_users: 2 }] })
    return new Response('{}', { status: 500 })
  }
  return { f, calls }
}
