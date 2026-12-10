import { useMemo, useState } from 'react'
import { GraduationCap, Users, BookOpen, CheckCircle2, Award, Search, X, PlugZap } from 'lucide-react'
import { useDashboardData } from '../hooks/useDashboardData'
import { useLmsData } from '../hooks/useLmsData'
import { buildLearningRows, learningTotals, type LearningRow } from '../lib/lmsAnalytics'
import { useAppStore } from '../store'
import { useTranslation } from '../lib/i18n'
import { LoadingState } from '../components/ui/LoadingState'
import { KPICard } from '../components/ui/KPICard'
import { EmptyState } from '../components/ui/EmptyState'

const fmtPct = (n: number | null) => (n === null ? '—' : `${n}%`)

function ResultCell({ r }: { r: LearningRow['simulator'] }) {
  if (!r) return <span className="text-slate-600">—</span>
  return (
    <span className={r.avgScore >= 70 ? 'text-success font-semibold' : 'text-danger font-semibold'}>
      {r.avgScore}% <span className="text-slate-600 font-normal">({r.count})</span>
    </span>
  )
}

export default function LearningPage() {
  const { language } = useAppStore()
  const t = useTranslation(language)
  const dash = useDashboardData()
  const lmsQ = useLmsData()

  const [selected, setSelected] = useState('')   // row key; '' = all users
  const [search, setSearch] = useState('')

  const lms = lmsQ.data ?? null
  const allRows = useMemo(
    () => buildLearningRows(dash.sims, dash.activities, lms),
    [dash.sims, dash.activities, lms],
  )
  const totals = useMemo(() => learningTotals(allRows), [allRows])

  const rows = useMemo(() => {
    let out = allRows
    if (selected) out = out.filter(r => r.key === selected)
    const q = search.trim().toLowerCase()
    if (q) out = out.filter(r => r.name.toLowerCase().includes(q) || (r.email ?? '').includes(q))
    return out
  }, [allRows, selected, search])

  const detail = selected ? allRows.find(r => r.key === selected) ?? null : null

  if (dash.isLoading || lmsQ.isLoading) return <LoadingState />

  if (lmsQ.isError) {
    return (
      <div className="flex flex-col items-center justify-center h-[60vh] gap-4">
        <p className="text-slate-400">{t('learn_error')}</p>
        <button onClick={() => lmsQ.refetch()} className="btn-primary">{t('retry')}</button>
      </div>
    )
  }

  if (lms && !lms.configured) {
    return (
      <div className="space-y-5">
        <Header title={t('learn_title')} subtitle={t('learn_subtitle')} />
        <div className="card">
          <EmptyState icon={PlugZap} title={t('learn_not_configured_title')} description={t('learn_not_configured_body')} />
        </div>
      </div>
    )
  }

  const statusLabel = (s: string) =>
    s === 'completed' ? t('learn_status_completed') : s === 'not_started' ? t('learn_status_not_started') : t('learn_status_in_progress')
  const statusClass = (s: string) =>
    s === 'completed' ? 'text-success bg-success/10' : s === 'not_started' ? 'text-slate-400 bg-slate-500/10' : 'text-warning bg-warning/10'

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <Header title={t('learn_title')} subtitle={t('learn_subtitle')} />
        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="learn-user">{t('learn_filter_user')}</label>
          <select
            id="learn-user"
            value={selected}
            onChange={e => setSelected(e.target.value)}
            className="bg-surface border border-line text-slate-300 text-xs rounded-lg px-3 py-1.5 focus:outline-none focus:border-accent cursor-pointer max-w-[14rem]"
          >
            <option value="">{t('learn_all_users')}</option>
            {allRows.map(r => <option key={r.key} value={r.key}>{r.name}</option>)}
          </select>
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-500 pointer-events-none" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder={t('learn_search')}
              aria-label={t('learn_search')}
              className="bg-surface border border-line text-slate-300 text-xs rounded-lg pl-8 pr-8 py-1.5 focus:outline-none focus:border-accent w-36 sm:w-48"
            />
            {search && (
              <button onClick={() => setSearch('')} aria-label="clear" className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300">
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" data-testid="learning-kpis">
        <KPICard index={0} icon={Users} variant="blue" label={t('learn_kpi_people')} value={totals.withLms} sublabel={t('learn_kpi_people_sub')} />
        <KPICard index={1} icon={BookOpen} variant="indigo" label={t('learn_kpi_enrollments')} value={totals.enrollments} sublabel={t('learn_kpi_enrollments_sub')} />
        <KPICard index={2} icon={CheckCircle2} variant="green" label={t('learn_kpi_completion')} value={totals.completionRate ?? '—'} suffix={totals.completionRate === null ? undefined : '%'} sublabel={`${totals.completedCourses} ${t('learn_kpi_completion_sub')}`} />
        <KPICard index={3} icon={Award} variant="amber" label={t('learn_kpi_grade')} value={totals.avgGrade ?? '—'} suffix={totals.avgGrade === null ? undefined : '%'} sublabel={t('learn_kpi_grade_sub')} />
      </div>

      {detail && (
        <div className="card p-4 space-y-3" data-testid="learning-detail">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-slate-100 font-semibold">{detail.name}</p>
              {detail.email && <p className="text-[11px] text-slate-500 font-mono">{detail.email}</p>}
            </div>
            <div className="flex gap-4 text-xs text-slate-400">
              <span>{t('learn_col_sim')}: <ResultCell r={detail.simulator} /></span>
              <span>{t('learn_col_coach')}: <ResultCell r={detail.coach} /></span>
            </div>
          </div>
          {detail.lms === null ? (
            <p className="text-sm text-slate-500">{t('learn_no_lms_account')}</p>
          ) : detail.courses.length === 0 ? (
            <p className="text-sm text-slate-500">{t('learn_no_results')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-line/40 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                    <th className="px-3 py-2">{t('learn_course')}</th>
                    <th className="px-3 py-2">{t('learn_status')}</th>
                    <th className="px-3 py-2 text-right">{t('learn_col_progress')}</th>
                    <th className="px-3 py-2 text-right hidden sm:table-cell">{t('learn_units')}</th>
                    <th className="px-3 py-2 text-right">{t('learn_col_grade')}</th>
                    <th className="px-3 py-2 text-right hidden md:table-cell">{t('learn_completed_on')}</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.courses.map(c => (
                    <tr key={c.courseId} className="border-b border-line/20">
                      <td className="px-3 py-2 text-slate-200">{c.courseTitle}</td>
                      <td className="px-3 py-2"><span className={`text-[11px] px-2 py-0.5 rounded-full ${statusClass(c.status)}`}>{statusLabel(c.status)}</span></td>
                      <td className="px-3 py-2 text-right text-slate-300">{fmtPct(c.progressRate)}</td>
                      <td className="px-3 py-2 text-right text-slate-500 hidden sm:table-cell">{c.completedUnits ?? '—'} / {c.totalUnits ?? '—'}</td>
                      <td className="px-3 py-2 text-right">{c.grade === null ? <span className="text-slate-600" title={t('learn_no_grade')}>—</span> : <span className={c.grade >= 70 ? 'text-success font-semibold' : 'text-danger font-semibold'}>{c.grade}%</span>}</td>
                      <td className="px-3 py-2 text-right text-slate-500 hidden md:table-cell">{c.completedAt ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm" data-testid="learning-table">
            <thead>
              <tr className="border-b border-line/40 text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                <th className="px-3 py-3">{t('learn_col_user')}</th>
                <th className="px-3 py-3 text-right">{t('learn_col_sim')}</th>
                <th className="px-3 py-3 text-right hidden sm:table-cell">{t('learn_col_coach')}</th>
                <th className="px-3 py-3 text-right">{t('learn_col_courses')}</th>
                <th className="px-3 py-3 text-right hidden sm:table-cell">{t('learn_col_progress')}</th>
                <th className="px-3 py-3 text-right">{t('learn_col_grade')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.key} className="border-b border-line/20 hover:bg-white/[0.02] cursor-pointer" onClick={() => setSelected(r.key)}>
                  <td className="px-3 py-3">
                    <p className="text-slate-200 font-medium truncate max-w-[160px] sm:max-w-xs">{r.name}</p>
                    {r.email && <p className="text-[11px] text-slate-600 font-mono truncate max-w-[160px] sm:max-w-xs">{r.email}</p>}
                  </td>
                  <td className="px-3 py-3 text-right"><ResultCell r={r.simulator} /></td>
                  <td className="px-3 py-3 text-right hidden sm:table-cell"><ResultCell r={r.coach} /></td>
                  <td className="px-3 py-3 text-right text-slate-300">
                    {r.lms ? `${r.lms.completed} / ${r.lms.enrolled}` : <span className="text-slate-600" title={t('learn_no_lms_account')}>—</span>}
                  </td>
                  <td className="px-3 py-3 text-right text-slate-400 hidden sm:table-cell">{fmtPct(r.lms?.avgProgress ?? null)}</td>
                  <td className="px-3 py-3 text-right">
                    {r.lms?.avgGrade == null ? <span className="text-slate-600">—</span> : <span className={r.lms.avgGrade >= 70 ? 'text-success font-semibold' : 'text-danger font-semibold'}>{r.lms.avgGrade}%</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rows.length === 0 && <div className="p-8 text-center text-slate-500 text-sm">{t('no_data')}</div>}
      </div>
    </div>
  )
}

function Header({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="flex items-center gap-3">
      <div className="w-9 h-9 rounded-xl bg-accent/10 border border-accent/20 flex items-center justify-center shrink-0">
        <GraduationCap className="w-4 h-4 text-accent" />
      </div>
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-slate-50 tracking-tight">{title}</h1>
        <p className="text-slate-500 text-sm mt-0.5">{subtitle}</p>
      </div>
    </div>
  )
}
