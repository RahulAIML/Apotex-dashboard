import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Shell } from './components/layout/Shell'
import { AuthProvider, useAuthContext } from './components/AuthProvider'
import OverviewPage from './pages/OverviewPage'
import SimulationsPage from './pages/SimulationsPage'
import ConversationalPage from './pages/ConversationalPage'
import LeaderboardPage from './pages/LeaderboardPage'
import ActivitiesPage from './pages/ActivitiesPage'
import OrganizationPage from './pages/OrganizationPage'
import CoachingPage from './pages/CoachingPage'
import LearningPage from './pages/LearningPage'
// RolPlay + Supervisors pages removed — Apotex has no RolPlay data (video_answers = 0)
import BusinessLinesPage from './pages/BusinessLinesPage'
import ReportsPage from './pages/ReportsPage'
import ExecutiveReportPage from './pages/ExecutiveReportPage'
import SettingsPage from './pages/SettingsPage'
import NotFoundPage from './pages/NotFoundPage'
import LoginPage from './pages/LoginPage'
import SignupPage from './pages/SignupPage'
import { ErrorBoundary } from './components/ui/ErrorBoundary'
import { AssistantWidget } from './components/assistant/AssistantWidget'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 5 * 60 * 1000, retry: 2, refetchOnWindowFocus: false },
  },
})

function AppRoutes() {
  const { isAuthenticated } = useAuthContext()

  if (!isAuthenticated) {
    return (
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/signup" element={<SignupPage />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    )
  }

  return (
    <>
      <Shell>
        <ErrorBoundary>
          <Routes>
            <Route path="/" element={<OverviewPage />} />
            <Route path="/simulations" element={<SimulationsPage />} />
            <Route path="/conversational" element={<ConversationalPage />} />
            <Route path="/leaderboard" element={<LeaderboardPage />} />
            <Route path="/activities" element={<ActivitiesPage />} />
            <Route path="/organization" element={<OrganizationPage />} />
            <Route path="/coaching" element={<CoachingPage />} />
            <Route path="/learning" element={<LearningPage />} />
            {/* /rolplay and /supervisors removed — Apotex has no RolPlay module */}
            <Route path="/business-lines" element={<BusinessLinesPage />} />
            <Route path="/reports" element={<ReportsPage />} />
            <Route path="/executive-report" element={<ExecutiveReportPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </ErrorBoundary>
      </Shell>
      <AssistantWidget />
    </>
  )
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <AppRoutes />
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  )
}
