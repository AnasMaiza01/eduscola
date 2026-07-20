import { useSubscription } from '../subscription';
import { useAuth } from '../auth';

/**
 * "May this caller perform staff-level writes on <feature>?"
 *
 * Two independent axes have to agree, and both matter:
 *
 *   1. ROLE — is the caller Admin/Manager? Several modules are readable by a
 *      Teacher/Student/Parent (a student must see their timetable, their own
 *      transcript, their competency levels) while the create/edit/delete actions
 *      on the same page are staff-only. The backend expresses that with
 *      `@Roles('Admin','Manager')` on the write handlers.
 *   2. PERMISSION — does the role's configurable `write` list include the
 *      feature? An Admin may revoke write from a Manager at /dashboard/roles,
 *      and the UI must honour that (Phase 21).
 *
 * Using only `canWrite()` is not sufficient for these pages: a role that holds
 * the feature for READ purposes can still satisfy a `write` check if an Admin
 * grants it, and the result is a button that renders and then 403s. Using only
 * the role check ignores tenant configuration. Requiring both keeps the UI
 * exactly as permissive as the API.
 *
 * This is for pages whose write actions are role-gated server-side. Pages where
 * writes are purely feature-gated (Courses, Classes, Grades…) should keep using
 * `canWrite()` alone — adding a role check there would wrongly strip Teachers of
 * grade entry.
 */
export function useStaffWrite(feature: string): boolean {
  const { canWrite } = useSubscription();
  const { user } = useAuth();
  const isStaff = user?.role === 'Admin' || user?.role === 'Manager';
  return isStaff && canWrite(feature);
}
