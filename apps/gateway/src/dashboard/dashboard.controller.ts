import { BadRequestException, Controller, Get, InternalServerErrorException, NotFoundException, Post, Body, Query, UseGuards } from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import {
  DashboardStatsResponse,
  DashboardUpcomingEventsResponse,
  SendConvocationSchema,
  SendConvocationResponse,
  ExamResponse,
} from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { CoreClient } from '../core-client.service';

/**
 * Tableau de bord (home dashboard) aggregation + exam convocations. Admin/Manager
 * only, and deliberately NOT @Feature-gated — the base dashboard is every
 * tier's home page, so it must stay reachable when 'ai' (Analytics) is locked.
 * Stats/events forward to the analytics plugin (pure bus aggregation, same
 * pattern as GET /analytics); convocations have no owning plugin — resolving
 * "everyone in this class" / "every teacher" and sending mail is gateway-only
 * composition over students/teachers/exams + core's MailService.
 */
const MAX_CONVOCATION_RECIPIENTS = 500;

@Controller('dashboard')
@UseGuards(AuthGuard, RolesGuard)
@Roles('Admin', 'Manager')
export class DashboardController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly core: CoreClient,
  ) {}

  private async call(targetPlugin: string, operation: string, payload: Record<string, unknown>) {
    const ctx = this.context.get();
    const res = await this.bus.request({
      targetPlugin,
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload,
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? `${operation} failed`);
    return res.payload as Record<string, unknown>;
  }

  @Get('stats')
  async stats(@Query('academicYearId') academicYearId?: string): Promise<DashboardStatsResponse> {
    const payload = await this.call('analytics', 'getDashboardStats', academicYearId ? { academicYearId } : {});
    return payload.stats as DashboardStatsResponse;
  }

  @Get('upcoming-events')
  async upcomingEvents(
    @Query('academicYearId') academicYearId?: string,
    @Query('days') days?: string,
    @Query('limit') limit?: string,
  ): Promise<DashboardUpcomingEventsResponse> {
    const payload = await this.call('analytics', 'getUpcomingEvents', {
      ...(academicYearId ? { academicYearId } : {}),
      ...(days ? { days: Number(days) } : {}),
      ...(limit ? { limit: Number(limit) } : {}),
    });
    return payload as unknown as DashboardUpcomingEventsResponse;
  }

  @Post('send-convocation')
  async sendConvocation(@Body() body: unknown): Promise<SendConvocationResponse> {
    const parsed = SendConvocationSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(parsed.error.issues[0]?.message ?? 'Invalid convocation request');
    const dto = parsed.data;
    const ctx = this.context.get();

    const examPayload = await this.call('exams', 'getById', { id: dto.examId });
    const exam = examPayload.exam as ExamResponse | null;
    if (!exam) throw new NotFoundException('Exam not found');

    const recipients = await this.resolveRecipients(dto.target, dto.classId);
    if (recipients.length === 0) {
      throw new BadRequestException('No recipients with an email address were found for this target.');
    }
    if (recipients.length > MAX_CONVOCATION_RECIPIENTS) {
      throw new BadRequestException(
        `This target has ${recipients.length} recipients, above the ${MAX_CONVOCATION_RECIPIENTS} sent-at-once limit. Narrow the target (e.g. a specific class) and try again.`,
      );
    }

    const tenant = await this.core.getTenant(ctx.tenantId).catch(() => null);
    const school = tenant?.name ?? 'your school';
    const subject = dto.subject?.trim() || `Exam convocation — ${exam.name}`;
    const details = [
      `Exam: ${exam.name}`,
      `Date: ${exam.date}`,
      `Time: ${exam.startTime}–${exam.endTime}`,
      exam.className ? `Class: ${exam.className}` : null,
      exam.room ? `Room: ${exam.room}` : null,
    ].filter((line): line is string => Boolean(line));
    const bodyText = dto.message?.trim() || details.join('\n');

    // Bounded concurrency (not one-at-a-time, not all-at-once) — a few hundred
    // recipients sent 8-wide keeps this within one request without hammering
    // the mail provider.
    const CONCURRENCY = 8;
    let sent = 0;
    let failed = 0;
    for (let i = 0; i < recipients.length; i += CONCURRENCY) {
      const batch = recipients.slice(i, i + CONCURRENCY);
      const results = await Promise.all(
        batch.map((r) =>
          this.core
            .sendMail({
              to: r.email,
              subject,
              text: `Hello ${r.name || ''},\n\n${bodyText}\n\n— ${school}`.trim(),
              html: this.renderHtml(school, r.name, details, dto.message?.trim() ?? null),
            })
            .catch(() => false),
        ),
      );
      for (const ok of results) if (ok) sent++; else failed++;
    }

    return { recipientCount: recipients.length, sent, failed };
  }

  private renderHtml(school: string, name: string, details: string[], customMessage: string | null): string {
    const greeting = `Hello${name ? ` <strong>${escapeHtml(name)}</strong>` : ''},`;
    const detailRows = details
      .map((line) => {
        const [label, ...rest] = line.split(': ');
        return `<tr><td style="padding:4px 12px 4px 0;color:#6b7280">${escapeHtml(label)}</td><td style="padding:4px 0"><strong>${escapeHtml(rest.join(': '))}</strong></td></tr>`;
      })
      .join('');
    return (
      `<div style="font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:520px;margin:auto;color:#1f2937">` +
      `<h2 style="margin:0 0 12px">Exam convocation</h2>` +
      `<p>${greeting}</p>` +
      (customMessage ? `<p>${escapeHtml(customMessage)}</p>` : '') +
      `<table style="border-collapse:collapse;margin:16px 0">${detailRows}</table>` +
      `<p style="color:#6b7280;font-size:13px">${escapeHtml(school)}</p></div>`
    );
  }

  /** Best-effort recipient resolution — a missing/disabled source yields no rows for that source, never an error. */
  private async resolveRecipients(target: string, classId?: string): Promise<Array<{ email: string; name: string }>> {
    let rows: Array<{ email: string; name: string }> = [];
    if (target === 'all-students' || target === 'class') {
      const payload = await this.call('students', 'list', classId ? { classId } : {}).catch(() => ({ students: [] }));
      const students = (payload.students as Array<Record<string, unknown>>) ?? [];
      rows = students
        .filter((s) => !s.is_cancelled && typeof s.email === 'string' && s.email)
        .map((s) => ({ email: String(s.email), name: String(s.name ?? `${s.first_name ?? ''} ${s.last_name ?? ''}`.trim()) }));
    } else if (target === 'all-teachers') {
      const payload = await this.call('teachers', 'list', {}).catch(() => ({ teachers: [] }));
      const teachers = (payload.teachers as Array<Record<string, unknown>>) ?? [];
      rows = teachers
        .filter((t) => typeof t.email === 'string' && t.email)
        .map((t) => ({ email: String(t.email), name: String(t.name ?? '') }));
    } else if (target === 'all-staff') {
      const ctx = this.context.get();
      const users = await this.core.listUsers(ctx.tenantId).catch(() => []);
      rows = users
        .filter((u) => u.role === 'Admin' || u.role === 'Manager')
        .map((u) => ({ email: u.email, name: u.full_name ?? u.email }));
    }
    const seen = new Set<string>();
    return rows.filter((r) => {
      const key = r.email.toLowerCase().trim();
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
