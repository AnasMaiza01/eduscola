import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { trackPageView } from '../analytics';

/**
 * Records a page view on every SPA navigation (cahier des charges §16 — "pages
 * les plus consultées" and "consultation des pages modules").
 *
 * A single-page app changes the URL without a document load, so nothing fires
 * on its own; this listens to the router instead. It renders nothing and lives
 * inside <BrowserRouter>, which is the only place `useLocation` is available.
 *
 * `/dashboard` is excluded. Those are AUTHENTICATED application screens, not the
 * public site §16 is about — measuring them would put a signed-in user's
 * navigation into the marketing analytics table, which is both useless for
 * conversion reporting and a privacy question nobody asked for.
 */
export function AnalyticsRouteTracker() {
  const { pathname } = useLocation();

  useEffect(() => {
    if (pathname.startsWith('/dashboard')) return;
    trackPageView(pathname);
  }, [pathname]);

  return null;
}
