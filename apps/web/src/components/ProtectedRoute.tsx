import { Navigate, Outlet } from 'react-router-dom';
import { useAuth } from '../auth';

/** If you're not logged in, bounce to /login. Otherwise show the page. */
export function ProtectedRoute() {
  const { user } = useAuth();
  return user ? <Outlet /> : <Navigate to="/login" replace />;
}
