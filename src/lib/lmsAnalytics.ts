/**
 * Joins LearnWorlds course progress and grades with the simulator and coach results, per user.
 *
 * The join key is the email: simulator sessions carry it in `Usuario`, LearnWorlds users in `email`. A person who
 * appears on only one side still gets a row (the other side is null, never zero: "no LMS account" and "0% progress"
 * are different facts).
 */
import type { Activity, Simulation } from '../api/types'
import type { LmsCourseProgress, LmsPayload } from '../api/lmsClient'
import { computeUserStats } from './analytics'

export interface ResultSummary { count: number; avgScore: number; passRate: number }

export interface LmsSummary {
  enrolled: number
  completed: number
  inProgress: number
  notStarted: number
  /** mean progress_rate across the user's courses, 0-100 */
  avgProgress: number | null
  /** mean grade over the courses that have one, 0-100 */
  avgGrade: number | null
}

export interface LearningRow {
  key: string
  name: string
  email: string | null
  simulator: ResultSummary | null
  coach: ResultSummary | null
  /** null: no LearnWorlds account found for this person */
  lms: LmsSummary | null
  courses: LmsCourseProgress[]
}

const round1 = (n: number) => Math.round(n * 10) / 10
const mean = (xs: number[]) => (xs.length ? round1(xs.reduce((a, b) => a + b, 0) / xs.length) : null)

/** A coach exercise: Coach Maestro / Coach Evaluador. Everything else is a simulator. */
export function isCoachActivity(a: Pick<Activity, 'Actividad_Nombre' | 'Caso_de_Uso'> | undefined): boolean {
  return /coach/i.test(`${a?.Actividad_Nombre ?? ''} ${a?.Caso_de_Uso ?? ''}`)
}

export function summarizeCourses(courses: LmsCourseProgress[]): LmsSummary {
  const grades = courses.map(c => c.grade).filter((g): g is number => g !== null)
  const progress = courses.map(c => c.progressRate).filter((p): p is number => p !== null)
  return {
    enrolled: courses.length,
    completed: courses.filter(c => c.status === 'completed').length,
    inProgress: courses.filter(c => c.status === 'in_progress').length,
    notStarted: courses.filter(c => c.status === 'not_started').length,
    avgProgress: mean(progress),
    avgGrade: mean(grades),
  }
}

function resultsByEmail(sims: Simulation[]): Map<string, { name: string; summary: ResultSummary }> {
  const out = new Map<string, { name: string; summary: ResultSummary }>()
  for (const u of computeUserStats(sims)) {
    const key = (u.userId || u.name).trim().toLowerCase()
    out.set(key, { name: u.name, summary: { count: u.count, avgScore: u.avgScore, passRate: u.passRate } })
  }
  return out
}

export function buildLearningRows(sims: Simulation[], activities: Activity[], lms: LmsPayload | null): LearningRow[] {
  const byId = new Map(activities.map(a => [a.ID_Caso_de_Uso, a]))
  const coachSims = sims.filter(s => isCoachActivity(byId.get(s.ID_Caso_de_Uso)))
  const simulatorSims = sims.filter(s => !isCoachActivity(byId.get(s.ID_Caso_de_Uso)))
  const simRes = resultsByEmail(simulatorSims)
  const coachRes = resultsByEmail(coachSims)

  const rows = new Map<string, LearningRow>()
  const rowFor = (key: string, name: string, email: string | null): LearningRow => {
    let r = rows.get(key)
    if (!r) {
      r = { key, name, email, simulator: null, coach: null, lms: null, courses: [] }
      rows.set(key, r)
    }
    return r
  }

  for (const [key, v] of simRes) rowFor(key, v.name, key.includes('@') ? key : null).simulator = v.summary
  for (const [key, v] of coachRes) rowFor(key, v.name, key.includes('@') ? key : null).coach = v.summary

  for (const u of lms?.users ?? []) {
    const key = u.email ?? `lms:${u.id}`
    const r = rowFor(key, u.name ?? u.email ?? u.id, u.email)
    if (!r.name || r.name === key) r.name = u.name ?? r.name
    r.lms = summarizeCourses(u.courses)
    r.courses = u.courses
  }

  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name))
}

export interface LearningTotals {
  people: number
  withLms: number
  enrollments: number
  completedCourses: number
  completionRate: number | null
  avgGrade: number | null
}

export function learningTotals(rows: LearningRow[]): LearningTotals {
  const lmsRows = rows.filter(r => r.lms)
  const enrollments = lmsRows.reduce((a, r) => a + r.lms!.enrolled, 0)
  const completed = lmsRows.reduce((a, r) => a + r.lms!.completed, 0)
  const grades = lmsRows.flatMap(r => r.courses.map(c => c.grade).filter((g): g is number => g !== null))
  return {
    people: rows.length,
    withLms: lmsRows.length,
    enrollments,
    completedCourses: completed,
    completionRate: enrollments > 0 ? round1((completed / enrollments) * 100) : null,
    avgGrade: mean(grades),
  }
}
