import type { INestApplication } from '@nestjs/common';
import { json, raw, urlencoded } from 'express';

/**
 * Request body ceilings, shared by every entrypoint that serves the gateway
 * (`main.ts` and the combined server `apps/server/src/dev.ts`, which is what
 * production runs) so a route raised in one is raised in the other.
 *
 * The 5 MB default covers base64 branding uploads (bounded again by the branding
 * contract). File routes travel as base64 JSON and get a larger ceiling; the real
 * size limit of each document is enforced by the plugin that stores it. Express
 * keeps the first parser that matches, so the specific routes come first.
 */
export function applyBodyLimits(app: INestApplication): void {
  // Stripe signs the exact bytes. A JSON parser would re-encode them and the
  // signature would fail. This parser runs first and marks the body consumed.
  app.use('/billing/stripe/webhook', raw({ type: 'application/json', limit: '1mb' }));
  // Final report and slides: 30 MB (STAGE_DELIVERABLE_MAX_MB), i.e. ~40 MB of base64.
  app.use(/^\/internships\/[^/]+\/files\/[^/]+$/, json({ limit: '42mb' }));
  // 10 MB files, i.e. ~13.4 MB of base64: internship paperwork, teacher files (feedback #734),
  // and the hospital conventions and department authorisations (iteam-sante #49).
  app.use('/internships', json({ limit: '15mb' }));
  app.use(/^\/teachers\/[^/]+\/files$/, json({ limit: '15mb' }));
  app.use(
    /^\/(health-plugin|v1\/health-university-internships\/stages)\/hospitals\/.+-document$/,
    json({ limit: '15mb' }),
  );
  app.use(json({ limit: '5mb' }));
  app.use(urlencoded({ extended: true, limit: '5mb' }));
}
