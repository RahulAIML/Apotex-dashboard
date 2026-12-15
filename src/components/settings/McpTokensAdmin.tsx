import { useCallback, useEffect, useState } from 'react'
import { Bot, Copy, Check, KeyRound, Trash2, Plus } from 'lucide-react'
import { MCP_TOOLS } from '../../utils/mcpTools'

interface TokenRow { id: string; name: string; hint: string; ownerEmail: string; createdAt: string; lastUsedAt: string | null; revokedAt: string | null }

const ENDPOINT = `${window.location.origin}/mcp`
const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '—')

function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false)
  return (
    <button
      onClick={() => { navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500) }) }}
      className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200"
      aria-label={label}
    >
      {done ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}{label}
    </button>
  )
}

/** Admin-only: create, list and revoke the tokens an agent (e.g. Grok Bot) uses to read Apotex data over MCP. */
export default function McpTokensAdmin({ es }: { es: boolean }) {
  const [tokens, setTokens] = useState<TokenRow[]>([])
  const [name, setName] = useState('')
  const [fresh, setFresh] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const res = await fetch('/api/admin/mcp-tokens')
    if (!res.ok) { setError(res.status === 403 ? (es ? 'Solo administradores.' : 'Administrators only.') : (es ? 'No se pudo cargar.' : 'Could not load tokens.')); return }
    setError(null)
    setTokens((await res.json()).tokens ?? [])
  }, [es])
  useEffect(() => { void load() }, [load])

  async function create() {
    setBusy(true)
    try {
      const res = await fetch('/api/admin/mcp-tokens', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setError(data.message ?? 'Error'); return }
      setFresh(data.token); setName(''); setError(null); await load()
    } finally { setBusy(false) }
  }
  async function revoke(id: string) {
    if (!window.confirm(es ? '¿Revocar este token? Dejará de funcionar de inmediato.' : 'Revoke this token? It stops working immediately.')) return
    await fetch(`/api/admin/mcp-tokens?id=${encodeURIComponent(id)}`, { method: 'DELETE' })
    await load()
  }

  const config = JSON.stringify({ mcpServers: { 'apotex-dashboard': { url: ENDPOINT, headers: { Authorization: 'Bearer apx_…' } } } }, null, 2)
  const examples = es
    ? ['¿Cuál es el promedio y la tasa de aprobación de este mes?', '¿Quiénes son los 5 asesores con peor desempeño en el simulador?', 'Resume el avance en LearnWorlds de cada asesor junto a sus resultados de coach.']
    : ['What is this month’s average score and pass rate?', 'Who are the 5 weakest advisors in the simulator?', 'Summarise each advisor’s LearnWorlds progress next to their coach results.']

  return (
    <div className="card p-5 space-y-4" data-testid="mcp-admin">
      <div className="flex items-center gap-2">
        <Bot className="w-4 h-4 text-accent" />
        <h2 className="text-xs font-semibold uppercase tracking-widest text-slate-600">{es ? 'Acceso para agentes (MCP)' : 'Agent access (MCP)'}</h2>
      </div>
      <p className="text-xs text-slate-500">
        {es ? 'Permite que un agente (p. ej. Grok Bot) consulte los datos de Apotex en modo solo lectura. Cada token es secreto: se muestra una sola vez.'
            : 'Lets an agent (e.g. Grok Bot) read Apotex data, read-only. Each token is secret: it is shown once.'}
      </p>

      <div className="space-y-2">
        <div className="flex gap-2">
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder={es ? 'Nombre (p. ej. Grok Bot)' : 'Name (e.g. Grok Bot)'}
            aria-label={es ? 'Nombre del token' : 'Token name'} className="flex-1 bg-surface border border-line text-slate-300 text-sm rounded-lg px-3 py-1.5 focus:outline-none focus:border-accent" />
          <button onClick={create} disabled={busy} className="btn-primary inline-flex items-center gap-1 disabled:opacity-50"><Plus className="w-4 h-4" />{es ? 'Crear token' : 'Create token'}</button>
        </div>
        {error && <p className="text-xs text-danger" role="alert">{error}</p>}
        {fresh && (
          <div className="rounded-lg border border-warning/40 bg-warning/5 p-3 space-y-1" data-testid="mcp-new-token">
            <p className="text-xs text-warning">{es ? 'Copia este token ahora; no se volverá a mostrar.' : 'Copy this token now; it will not be shown again.'}</p>
            <code className="block break-all text-xs text-slate-200 font-mono">{fresh}</code>
            <div className="flex gap-3"><CopyButton text={fresh} label={es ? 'Copiar' : 'Copy'} /><button className="text-xs text-slate-500 hover:text-slate-300" onClick={() => setFresh(null)}>{es ? 'Ocultar' : 'Hide'}</button></div>
          </div>
        )}
      </div>

      <table className="w-full text-left text-xs">
        <thead><tr className="text-slate-500 uppercase tracking-wider border-b border-line/40">
          <th className="py-2 pr-2">{es ? 'Nombre' : 'Name'}</th><th className="pr-2">Token</th><th className="pr-2 hidden sm:table-cell">{es ? 'Creado por' : 'Created by'}</th><th className="pr-2 hidden md:table-cell">{es ? 'Último uso' : 'Last used'}</th><th />
        </tr></thead>
        <tbody>
          {tokens.map((t) => (
            <tr key={t.id} className={`border-b border-line/20 ${t.revokedAt ? 'opacity-50' : ''}`}>
              <td className="py-2 pr-2 text-slate-200">{t.name}</td>
              <td className="pr-2 font-mono text-slate-400"><KeyRound className="inline w-3 h-3 mr-1" />{t.hint}</td>
              <td className="pr-2 text-slate-500 hidden sm:table-cell">{t.ownerEmail}</td>
              <td className="pr-2 text-slate-500 hidden md:table-cell">{t.revokedAt ? (es ? 'Revocado' : 'Revoked') : fmt(t.lastUsedAt)}</td>
              <td className="text-right">{!t.revokedAt && <button onClick={() => revoke(t.id)} aria-label={es ? 'Revocar' : 'Revoke'} className="text-slate-500 hover:text-danger"><Trash2 className="w-3.5 h-3.5" /></button>}</td>
            </tr>
          ))}
          {tokens.length === 0 && <tr><td colSpan={5} className="py-3 text-slate-600">{es ? 'Aún no hay tokens.' : 'No tokens yet.'}</td></tr>}
        </tbody>
      </table>

      <details open className="space-y-3" data-testid="mcp-guide">
        <summary className="text-sm font-medium text-slate-200 cursor-pointer">{es ? 'Cómo conectar un agente' : 'How to connect an agent'}</summary>
        <div className="text-xs text-slate-400 space-y-2">
          <p>{es ? 'Dirección (POST, JSON-RPC):' : 'Address (POST, JSON-RPC):'} <code className="text-slate-200">{ENDPOINT}</code> <CopyButton text={ENDPOINT} label={es ? 'Copiar' : 'Copy'} /></p>
          <p>{es ? 'Encabezado:' : 'Header:'} <code className="text-slate-200">Authorization: Bearer apx_…</code></p>
          <pre className="bg-black/30 rounded-lg p-3 overflow-x-auto text-slate-300">{config}</pre>
          <CopyButton text={config} label={es ? 'Copiar configuración' : 'Copy config'} />
          <p className="pt-1 text-slate-500">{es ? 'Preguntas de ejemplo:' : 'Example questions:'}</p>
          <ul className="list-disc pl-5">{examples.map((e) => <li key={e}>{e}</li>)}</ul>
          <p className="pt-1 text-slate-500">{es ? 'Herramientas (solo lectura):' : 'Tools (read-only):'}</p>
          <p className="font-mono text-slate-300">{MCP_TOOLS.join(', ')}</p>
        </div>
      </details>
    </div>
  )
}
