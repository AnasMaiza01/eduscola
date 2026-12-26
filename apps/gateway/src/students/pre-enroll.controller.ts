import { BadRequestException, Body, Controller, Post, Req } from '@nestjs/common';
import { v4 as uuid } from 'uuid';
import { EventBus } from '@eduscola/bus';
import { recordedSex } from '@eduscola/contracts';
import { Public } from '../auth/public.decorator';
import { resolvePublicTenant } from '../public/public-tenant';
import { CoreClient } from '../core-client.service';
import { AntiSpamService } from '../leads/anti-spam.service';
import { optionalStudentPhotoFields } from './student-photo.util';

/**
 * PUBLIC pre-enrollment form (Scolarité "Pré-inscription") — no auth, tenant
 * resolved from the request the same way as /contact and /public/programs
 * (subdomain / X-Tenant-Code / PUBLIC_TENANT_CODE). Lands in the SCHOOL's own
 * `students` plugin as a `status: 'pre_enrolled'` row for the Scolarité page's
 * "Pré-inscriptions" tab to review — deliberately not the control-plane `leads`
 * table (a pre-enrollment is a specific school's applicant, not a platform
 * prospect). Reuses AntiSpamService's generic per-IP `throttle` (a dedicated
 * bucket, not the lead form's — a genuine applicant shouldn't share a spam
 * quota with the marketing site's contact form) plus a honeypot field.
 */
@Controller('pre-enroll')
export class PreEnrollController {
  constructor(
    private readonly bus: EventBus,
    private readonly core: CoreClient,
    private readonly antiSpam: AntiSpamService,
  ) {}

  @Public()
  @Post()
  async submit(@Req() req: unknown, @Body() body: Record<string, unknown>) {
    // Honeypot: a field no human sees or fills.
    if (typeof body?.website === 'string' && body.website.trim() !== '') {
      throw new BadRequestException('Submission rejected.');
    }
    const ip = ((req as { ip?: string })?.ip ?? 'unknown') as string;
    if (this.antiSpam.throttle(`pre-enroll:${ip}`, Number(process.env.PRE_ENROLL_RATE_LIMIT) || 5, 3_600_000)) {
      throw new BadRequestException('Too many submissions from this address. Please try again later.');
    }

    const tenantId = resolvePublicTenant(req);
    const firstName = String(body.firstName ?? '').trim();
    const lastName = String(body.lastName ?? '').trim();
    const email = String(body.email ?? '').trim();
    if (!firstName || !lastName || !email) {
      throw new BadRequestException('firstName, lastName and email are required');
    }
    if (!recordedSex(body.gender)) throw new BadRequestException('gender is required (male or female)');

    // An applicant's photo is the one binary this PUBLIC route accepts, and it
    // ends up rendered as an <img src> on the admissions screens — so it is
    // validated (format, byte budget, real pixel dimensions) exactly as an
    // Admin's upload is, rather than forwarded as an opaque string.
    const photoFields = optionalStudentPhotoFields(body);

    const res = await this.bus.request({
      targetPlugin: 'students',
      operation: 'preEnroll',
      version: 1,
      tenantId,
      source: 'gateway',
      correlationId: uuid(),
      payload: {
        firstName,
        lastName,
        email,
        dateOfBirth: body.dateOfBirth,
        placeOfBirth: body.placeOfBirth,
        cin: body.cin,
        gender: body.gender,
        ...photoFields,
        phone: body.phone,
        bacType: body.bacType,
        bacYear: body.bacYear,
        previousInstitution: body.previousInstitution,
      },
    });
    if (!res.ok) throw new BadRequestException(res.error?.message ?? 'pre-enrollment failed');

    await this.sendConfirmation(tenantId, email, firstName).catch(() => undefined);
    return res.payload; // { student }
  }

  private async sendConfirmation(tenantId: string, email: string, firstName: string): Promise<void> {
    const tenant = await this.core.getTenant(tenantId).catch(() => null);
    const school = tenant?.name ?? 'the school';
    const subject = `Your pre-enrollment at ${school}`;
    const text =
      `Hello ${firstName},\n\n` +
      `We've received your pre-enrollment request at ${school}. ` +
      `Our admissions team will review it and get back to you with the next steps.`;
    const html =
      `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:520px;margin:auto;color:#1f2937">` +
      `<h2 style="margin:0 0 12px">Pre-enrollment received</h2>` +
      `<p>Hello <strong>${firstName}</strong>, we've received your pre-enrollment request at ${school}.</p>` +
      `<p>Our admissions team will review it and get back to you with the next steps.</p>` +
      `</div>`;
    await this.core.sendMail({ to: email, subject, text, html, schoolCode: tenantId, lang: 'en' });
  }
}
