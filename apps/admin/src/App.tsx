import { ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { isAuthed } from './api';
import { Layout } from './ui';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { TenantsPage } from './pages/TenantsPage';
import { TenantDetailPage } from './pages/TenantDetailPage';
import { UsersPage } from './pages/UsersPage';
import { UserDetailPage } from './pages/UserDetailPage';
import { LeadsPage } from './pages/LeadsPage';
import { SubscriptionRequestsPage } from './pages/SubscriptionRequestsPage';
import { RegistrationsPage } from './pages/RegistrationsPage';
import { FeedbackPage } from './pages/FeedbackPage';
import { AuditPage } from './pages/AuditPage';
import { BackupPage } from './pages/BackupPage';
import { HealthPage } from './pages/HealthPage';
import { CmsPage } from './pages/CmsPage';
import { SiteAnalyticsPage } from './pages/SiteAnalyticsPage';
import { SecurityPage } from './pages/SecurityPage';

/** Gate every backoffice route behind a stored session; server enforces too. */
function Protected({ children }: { children: ReactNode }) {
  if (!isAuthed()) return <Navigate to="/login" replace />;
  return <Layout>{children}</Layout>;
}

/**
 * BASE_URL is Vite's `base` (see vite.config.ts): '/' in dev, '/backoffice/'
 * when built as a sub-path. Without the basename every route would resolve
 * against the domain root and 404 through nginx.
 */
export default function App() {
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '')}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/dashboard" element={<Protected><DashboardPage /></Protected>} />
        <Route path="/tenants" element={<Protected><TenantsPage /></Protected>} />
        <Route path="/tenants/:id" element={<Protected><TenantDetailPage /></Protected>} />
        <Route path="/users" element={<Protected><UsersPage /></Protected>} />
        <Route path="/users/:id" element={<Protected><UserDetailPage /></Protected>} />
        <Route path="/leads" element={<Protected><LeadsPage /></Protected>} />
        <Route path="/plan-requests" element={<Protected><SubscriptionRequestsPage /></Protected>} />
        <Route path="/registrations" element={<Protected><RegistrationsPage /></Protected>} />
        <Route path="/feedback" element={<Protected><FeedbackPage /></Protected>} />
        <Route path="/audit" element={<Protected><AuditPage /></Protected>} />
        <Route path="/health" element={<Protected><HealthPage /></Protected>} />
        <Route path="/backup" element={<Protected><BackupPage /></Protected>} />
        <Route path="/cms" element={<Protected><CmsPage /></Protected>} />
        <Route path="/analytics" element={<Protected><SiteAnalyticsPage /></Protected>} />
        <Route path="/security" element={<Protected><SecurityPage /></Protected>} />
        <Route path="*" element={<Navigate to={isAuthed() ? '/dashboard' : '/login'} replace />} />
      </Routes>
    </BrowserRouter>
  );
}
