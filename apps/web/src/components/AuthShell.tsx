import { ReactNode } from 'react';
import { Logo } from './Logo';

/**
 * Two-column auth layout ported from the original eduscola login: the form on the
 * left (logo + heading + fields), a brand→accent gradient brand panel on the right
 * (hidden on small screens). Shared by the Login and Register pages.
 */
export function AuthShell({
  title,
  subtitle,
  children,
  footer,
  tagline = 'Teaching and learning, all in one place.',
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer: ReactNode;
  tagline?: string;
}) {
  return (
    <div className="grid min-h-full lg:grid-cols-2">
      {/* Form column */}
      <div className="flex items-center justify-center px-4 py-10 sm:px-6">
        <div className="w-full max-w-sm animate-fade-up">
          <Logo to="/" className="h-8 w-auto" />
          <h1 className="mt-8 text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-1.5 text-sm text-surface-500 dark:text-surface-400">{subtitle}</p>
          <div className="mt-8">{children}</div>
          <div className="mt-6 text-center text-sm text-surface-500 dark:text-surface-400">{footer}</div>
        </div>
      </div>

      {/* Brand panel */}
      <div className="relative hidden overflow-hidden bg-gradient-to-br from-brand-600 via-brand-700 to-accent-600 lg:block">
        <div className="bg-grid absolute inset-0 opacity-20" />
        <div className="relative flex h-full flex-col justify-center px-12 text-white">
          <h2 className="max-w-md text-3xl font-semibold leading-tight tracking-tight">{tagline}</h2>
          <p className="mt-4 max-w-md text-white/80">
            Courses, students and teachers together in one place — build lessons, grade work and track
            progress from a single platform.
          </p>
          <div className="mt-8 flex flex-wrap gap-2">
            {['Cloud LMS', 'Always in sync', 'Secure by design'].map((b) => (
              <span key={b} className="rounded-full bg-white/15 px-3 py-1 text-xs font-medium ring-1 ring-inset ring-white/20">
                {b}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
