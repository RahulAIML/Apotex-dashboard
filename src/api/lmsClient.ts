/**
 * LearnWorlds data for the Learning page. Fetched from the Vercel Function /api/lms (api/lms.js), which holds the
 * LearnWorlds credentials; nothing secret ever reaches the browser.
 */
import type { LmsPayload } from './lmsTypes'

export type { LmsPayload, LmsUser, LmsCourse, LmsCourseProgress } from './lmsTypes'

export async function fetchLms(): Promise<LmsPayload> {
  const res = await fetch('/api/lms')
  if (!res.ok) throw new Error(`LMS HTTP ${res.status}`)
  const json = await res.json()
  if (!json || typeof json.configured !== 'boolean' || !Array.isArray(json.users) || !Array.isArray(json.courses)) {
    throw new Error('LMS response has an unexpected shape')
  }
  return json as LmsPayload
}
