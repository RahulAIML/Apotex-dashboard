/** Shapes returned by GET /api/lms (api/lms.js, built in server/lms-learnworlds.js). */
export interface LmsCourseProgress {
  courseId: string
  courseTitle: string
  status: 'completed' | 'in_progress' | 'not_started'
  /** 0-100 */
  progressRate: number | null
  /** 0-100; null when the course has no graded unit (LearnWorlds reports 0 for that, which is not a real zero). */
  grade: number | null
  completedUnits: number | null
  totalUnits: number | null
  /** seconds */
  timeOnCourse: number | null
  /** YYYY-MM-DD */
  completedAt: string | null
}

export interface LmsUser {
  id: string
  email: string | null
  name: string | null
  courses: LmsCourseProgress[]
}

export interface LmsCourse { id: string; title: string }

export interface LmsPayload {
  configured: boolean
  generatedAt: string
  courses: LmsCourse[]
  users: LmsUser[]
}
