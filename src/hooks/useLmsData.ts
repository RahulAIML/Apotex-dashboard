import { useQuery } from '@tanstack/react-query'
import { fetchLms } from '../api/lmsClient'

/** LearnWorlds progress per user. Slow upstream (one call per user), so it is cached for 10 minutes client-side too. */
export function useLmsData() {
  return useQuery({ queryKey: ['lms'], queryFn: fetchLms, staleTime: 10 * 60 * 1000, retry: 1 })
}
