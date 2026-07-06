import { ReactNode } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth';
import { BrandingProvider } from './branding';
import { ProtectedRoute } from './components/ProtectedRoute';
import { AppShell } from './shell/AppShell';
import { LandingPage } from './pages/LandingPage';
import { LoginPage } from './pages/LoginPage';
import { RegisterPage } from './pages/RegisterPage';
import { DashboardPage } from './pages/DashboardPage';
import { StudentsPage } from './pages/StudentsPage';
import { TeachersPage } from './pages/TeachersPage';
import { CoursesPage } from './pages/CoursesPage';
import { ClassesPage } from './pages/ClassesPage';
import { GradesPage } from './pages/GradesPage';
import { TranscriptsPage } from './pages/TranscriptsPage';
import { AttendancePage } from './pages/AttendancePage';
import { ExamsPage } from './pages/ExamsPage';
import { ProgramsPage } from './pages/ProgramsPage';
import { ModulesPage } from './pages/ModulesPage';
import { RolesPage } from './pages/RolesPage';
import { PaymentsPage } from './pages/PaymentsPage';
import { TeacherPaymentsPage } from './pages/TeacherPaymentsPage';
import { ApplicantsPage } from './pages/ApplicantsPage';
import { ApplyPage } from './pages/ApplyPage';
import { RoomsPage } from './pages/RoomsPage';
import { CalendarPage } from './pages/CalendarPage';
import { SettingsPage } from './pages/SettingsPage';

/** Route gate: only Admins may enter; everyone else bounces to the dashboard. */
function AdminOnly({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  return user?.role === 'Admin' ? <>{children}</> : <Navigate to="/dashboard" replace />;
}

/**
 * Entry flow:
 *   PUBLIC:    / (landing), /login, /register — no auth required
 *   PROTECTED: /dashboard + all admin routes (ProtectedRoute → /login if no token)
 *   authed users on /login//register are bounced to /dashboard (handled in-page)
 *   unknown path → landing
 */
export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          {/* Public, no auth */}
          <Route path="/" element={<LandingPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/apply" element={<ApplyPage />} />

          {/* Protected admin app */}
          <Route element={<ProtectedRoute />}>
            <Route element={<BrandingProvider><AppShell /></BrandingProvider>}>
              <Route path="/dashboard" element={<DashboardPage />} />
              <Route path="/students" element={<StudentsPage />} />
              <Route path="/teachers" element={<TeachersPage />} />
              <Route path="/courses" element={<CoursesPage />} />
              <Route path="/classes" element={<ClassesPage />} />
              <Route path="/grades" element={<GradesPage />} />
              <Route path="/transcripts" element={<TranscriptsPage />} />
              <Route path="/attendance" element={<AttendancePage />} />
              <Route path="/exams" element={<ExamsPage />} />
              <Route path="/payments" element={<PaymentsPage />} />
              <Route path="/teacher-payments" element={<TeacherPaymentsPage />} />
              <Route path="/rooms" element={<RoomsPage />} />
              <Route path="/calendar" element={<CalendarPage />} />
              <Route path="/programs" element={<ProgramsPage />} />
              <Route path="/modules" element={<ModulesPage />} />
              <Route path="/roles" element={<AdminOnly><RolesPage /></AdminOnly>} />
              <Route path="/applicants" element={<AdminOnly><ApplicantsPage /></AdminOnly>} />
              <Route path="/settings" element={<AdminOnly><SettingsPage /></AdminOnly>} />
            </Route>
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
