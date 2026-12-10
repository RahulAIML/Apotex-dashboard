import { describe, it, expect } from 'vitest'
import { buildLearningRows, learningTotals, summarizeCourses, isCoachActivity } from '../lmsAnalytics'
import type { Activity, Simulation } from '../../api/types'
import type { LmsCourseProgress, LmsPayload } from '../../api/lmsClient'

const ACTS: Activity[] = [
  { ID_Caso_de_Uso: 71, Caso_de_Uso: 'Modelo APECS', Actividad_Nombre: 'Simulador DM' },
  { ID_Caso_de_Uso: 174, Caso_de_Uso: 'Periamid', Actividad_Nombre: 'Coach Maestro' },
  { ID_Caso_de_Uso: 111, Caso_de_Uso: 'Evaluación de Productos 1', Actividad_Nombre: 'Coach Evaluador' },
]

const sim = (over: Partial<Simulation>): Simulation => ({
  Calificacion: 80, Diagnostico_Final: 'ALTO', Fecha_y_Hora: '2026-11-02 10:00:00', ID_Caso_de_Uso: 71, ID_Sim: Math.floor(Math.random() * 1e6),
  Pregunta_1: null, Pregunta_2: null, Pregunta_3: null, Pregunta_4: null, Pregunta_5: null, Pregunta_6: null,
  Puntos_1: null, Puntos_2: null, Puntos_3: null, Puntos_4: null, Puntos_5: null, Puntos_6: null, Puntos_Totales: 0,
  Respuesta_1: null, Respuesta_2: null, Respuesta_3: null, Respuesta_4: null, Respuesta_5: null, Respuesta_6: null,
  Retroalimentacion_1: null, Retroalimentacion_2: null, Retroalimentacion_3: null, Retroalimentacion_4: null, Retroalimentacion_5: null, Retroalimentacion_6: null,
  Usuario: 'ana@apotex.com', Usuario_Nombre: 'Ana López',
  ...over,
})

const course = (over: Partial<LmsCourseProgress>): LmsCourseProgress => ({
  courseId: 'c1', courseTitle: 'Producto A', status: 'completed', progressRate: 100, grade: 90,
  completedUnits: 5, totalUnits: 5, timeOnCourse: null, completedAt: '2026-10-01', ...over,
})

const LMS: LmsPayload = {
  configured: true, generatedAt: 'x', courses: [],
  users: [
    { id: 'u1', email: 'ana@apotex.com', name: 'Ana L.', courses: [course({}), course({ courseId: 'c2', status: 'in_progress', progressRate: 50, grade: null })] },
    { id: 'u2', email: 'solo.lms@apotex.com', name: 'Solo LMS', courses: [] },
  ],
}

describe('isCoachActivity', () => {
  it('recognises Coach Maestro and Coach Evaluador, not simulators', () => {
    expect(isCoachActivity(ACTS[1])).toBe(true)
    expect(isCoachActivity(ACTS[2])).toBe(true)
    expect(isCoachActivity(ACTS[0])).toBe(false)
    expect(isCoachActivity(undefined)).toBe(false)
  })
})

describe('summarizeCourses', () => {
  it('counts statuses and averages progress and only the courses that have a grade', () => {
    const s = summarizeCourses([course({}), course({ status: 'in_progress', progressRate: 50, grade: null }), course({ status: 'not_started', progressRate: 0, grade: 70 })])
    expect(s).toEqual({ enrolled: 3, completed: 1, inProgress: 1, notStarted: 1, avgProgress: 50, avgGrade: 80 })
  })
  it('no courses: zero counts and null averages, never NaN', () => {
    expect(summarizeCourses([])).toEqual({ enrolled: 0, completed: 0, inProgress: 0, notStarted: 0, avgProgress: null, avgGrade: null })
  })
  it('no graded course: avgGrade is null, not 0', () => {
    expect(summarizeCourses([course({ grade: null })]).avgGrade).toBeNull()
  })
})

describe('buildLearningRows', () => {
  const sims = [
    sim({ Calificacion: 80 }), sim({ Calificacion: 60 }),               // simulator: avg 70, 2 sessions
    sim({ ID_Caso_de_Uso: 174, Calificacion: 90 }),                      // coach
    sim({ Usuario: 'bruno@apotex.com', Usuario_Nombre: 'Bruno Díaz', Calificacion: 50 }),
  ]

  it('joins simulator, coach and LearnWorlds by email on ONE row per person', () => {
    const rows = buildLearningRows(sims, ACTS, LMS)
    const ana = rows.filter(r => r.email === 'ana@apotex.com')
    expect(ana).toHaveLength(1)
    expect(ana[0].simulator).toMatchObject({ count: 2, avgScore: 70 })
    expect(ana[0].coach).toMatchObject({ count: 1, avgScore: 90 })
    expect(ana[0].lms).toMatchObject({ enrolled: 2, completed: 1, avgGrade: 90 })
    expect(ana[0].courses).toHaveLength(2)
  })

  it('the join ignores email case', () => {
    const rows = buildLearningRows([sim({ Usuario: 'ANA@Apotex.com' })], ACTS, LMS)
    expect(rows.filter(r => r.lms && r.simulator)).toHaveLength(1)
  })

  it('a person with simulator results but no LearnWorlds account has lms: null, not zeros', () => {
    const bruno = buildLearningRows(sims, ACTS, LMS).find(r => r.email === 'bruno@apotex.com')!
    expect(bruno.lms).toBeNull()
    expect(bruno.courses).toEqual([])
    expect(bruno.simulator?.count).toBe(1)
    expect(bruno.coach).toBeNull()
  })

  it('a LearnWorlds user with no simulator or coach results still gets a row, with null results', () => {
    const solo = buildLearningRows(sims, ACTS, LMS).find(r => r.email === 'solo.lms@apotex.com')!
    expect(solo.simulator).toBeNull()
    expect(solo.coach).toBeNull()
    expect(solo.lms).toMatchObject({ enrolled: 0, avgGrade: null })
    expect(solo.name).toBe('Solo LMS')
  })

  it('the simulator name wins over the LearnWorlds name for the display name', () => {
    expect(buildLearningRows(sims, ACTS, LMS).find(r => r.email === 'ana@apotex.com')!.name).toBe('Ana López')
  })

  it('LearnWorlds not connected (null) or not configured: only simulator and coach rows, lms null everywhere', () => {
    for (const l of [null, { ...LMS, configured: false, users: [] }]) {
      const rows = buildLearningRows(sims, ACTS, l)
      expect(rows.map(r => r.email).sort()).toEqual(['ana@apotex.com', 'bruno@apotex.com'])
      expect(rows.every(r => r.lms === null)).toBe(true)
    }
  })

  it('a LearnWorlds user without an email gets their own row keyed by id', () => {
    const rows = buildLearningRows([], ACTS, { ...LMS, users: [{ id: 'u9', email: null, name: 'No Email', courses: [] }] })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ key: 'lms:u9', email: null, name: 'No Email' })
  })

  it('rows are sorted by name', () => {
    const names = buildLearningRows(sims, ACTS, LMS).map(r => r.name)
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
  })
})

describe('learningTotals', () => {
  it('totals over people WITH a LearnWorlds account', () => {
    const t = learningTotals(buildLearningRows([sim({}), sim({ Usuario: 'bruno@apotex.com', Usuario_Nombre: 'Bruno' })], ACTS, LMS))
    expect(t).toMatchObject({ people: 3, withLms: 2, enrollments: 2, completedCourses: 1, completionRate: 50, avgGrade: 90 })
  })
  it('nothing enrolled: null rates, never NaN', () => {
    expect(learningTotals([])).toEqual({ people: 0, withLms: 0, enrollments: 0, completedCourses: 0, completionRate: null, avgGrade: null })
  })
})
