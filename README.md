# Apotex Analytics Dashboard

Production-ready analytics dashboard for Apotex, built on the Gentera dashboard baseline.

## Architecture

```
Browser
  ↓
Vite Dev Server (proxy)
  ↓
┌─────────────────────────────────────────────────┐
│            serv.aux-rolplay.com                 │
│                                                 │
│  /apotex/api/...      → Python Flask (Docker)   │
│    dim_actividades         use cases 71,111,    │
│    rol_play_sim_extractor  128,174,175,176       │
│    members / admins                             │
│                                                 │
│  /apotex/bridge/...   → PHP Bridge (Docker)     │
│    kpi.overview            rolplay_apotex_robin │
│    kpi.activity_summary    138.68.248.149       │
│    kpi.leaderboard                              │
│    kpi.score_trend                              │
│    kpi.completion_rate                          │
│    list.members / admins                        │
│    list.assignments                             │
│    kpi.login_activity                           │
└─────────────────────────────────────────────────┘
```

## Pages

| Route | Page | Data Source |
|-------|------|-------------|
| `/` | Overview | Simulator endpoints |
| `/simulations` | Simulations | Simulator endpoints |
| `/leaderboard` | Leaderboard | Simulator endpoints |
| `/activities` | Activities | Simulator endpoints |
| `/organization` | Organization | Members + Admins |
| `/coaching` | Coaching | Simulator endpoints |
| `/rolplay` | **Bridge Analytics** | PHP Bridge (all KPIs) |
| `/supervisors` | **Teams & Assignments** | PHP Bridge |
| `/business-lines` | Business Lines | Simulator endpoints |
| `/reports` | Reports | Simulator + Bridge |
| `/learning` | **Learning (LearnWorlds)** | `/api/lms` Vercel Function -> LearnWorlds + simulator data |
| `/settings` | Settings | Static |

## Setup

```bash
npm install
cp .env.example .env
# Add VITE_GEMINI_API_KEY if you want the AI assistant
npm run dev
```

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `VITE_GEMINI_API_KEY` | Optional | Gemini API key for AI assistant |
| `VITE_GEMINI_MODEL` | Optional | Default: `gemini-2.0-flash` |
| `PORT` | Optional | Production port, default `4173` |

## LearnWorlds (Learning page)

Course progress and grades per user, next to simulator and coach results, with a filter by user. The browser calls
`/api/lms` (`api/lms.js`, a Vercel Function that requires the dashboard login), which holds the credentials and talks to LearnWorlds
(`server/lms-learnworlds.js`, ported from the RolPlay self-service dashboard's LMS connector). Results are joined by email.

Set in Vercel (Production and Preview), then redeploy: `LMS_API_URL`, `LMS_CLIENT_ID`, `LMS_CLIENT_SECRET`
(or `LMS_ACCESS_TOKEN`). `LMS_APOTEX_*` names also work. Not set: the page says LearnWorlds is not connected.
Tests: `npm test`. Local run of the function: `vercel dev` (plain `npm run dev` serves the pages only).

## Agent access (MCP, e.g. Grok Bot)

`POST https://<host>/mcp` (JSON-RPC 2.0, stateless) gives an agent read-only access to the Apotex figures the dashboard
shows (overview, ranking, trend, sessions, members, and LearnWorlds progress when connected). An administrator creates a
token in **Settings > Agent access**; it starts with `apx_`, is shown once, and only its SHA-256 is stored (table
`mcp_tokens`, created on first use). Send it as `Authorization: Bearer apx_...`. Limits: 60 calls/min per token; tools
take only dates/limits/search (an input named `sql`, `client_id` or `tenant` is rejected); no raw-SQL tool. Revoking is
immediate. Check a deployment: `npm run verify:mcp -- --url https://<host> --token apx_...`.

## Confidential Data Policy

- No credentials, IPs, or passwords are stored in this repository
- All API endpoints are proxied — the browser never sees server IPs
- DB credentials live only in the `.env` file on the server (not committed)
- The `.gitignore` excludes all `.env` files

## KPI Documentation

See [KPI_MAPPING.md](./KPI_MAPPING.md) for full KPI mapping: Gentera → Apotex.

## Schema Documentation

See [SCHEMA.md](./SCHEMA.md) for full database schema: tables, columns, relationships.
