import { BadRequestException, Controller, Get, InternalServerErrorException, Query, UseGuards } from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import {
  StatisticsAttendance,
  StatisticsEnrollment,
  StatisticsFinance,
  StatisticsGrades,
  StatisticsOverview,
  StatisticsQuerySchema,
  StatisticsTeachers,
} from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';

/**
 * Statistics — institution-level figures, /statistics/*. Thin forwarder to the
 * analytics plugin's getStatistics* ops (which compose SQL aggregates from the
 * plugins owning the data).
 *
 * Authorization, all server-side:
 *  - `statistics` on every route (tier: Professional+; role: its `view`), and
 *    each section ALSO needs its own key — FeatureGuard MERGES handler and
 *    controller keys, so /grades demands statistics + grades, /finance
 *    statistics + student-payments, etc. A Manager without `student-payments`
 *    gets 403 on /finance even with `statistics`.
 *  - Admin and Manager only (this first version). Teacher/Student/Parent and
 *    custom roles are refused even if granted the key: the figures are
 *    whole-institution aggregates, and ScopeService has no scoped variant of
 *    them yet. @Roles is controller-level only — RolesGuard does not merge.
 *  - Tenant: the bus request carries the JWT's tenant; plugins query t_<id> only.
 * No response carries a student's name, e-mail or id.
 */
@Controller('statistics')
@UseGuards(AuthGuard, FeatureGuard, RolesGuard)
@Feature('statistics')
@Roles('Admin', 'Manager')
export class StatisticsController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
  ) {}

  private async call<T>(operation: string, academicYearId?: string): Promise<T> {
    const parsed = StatisticsQuerySchema.safeParse({ academicYearId: academicYearId || undefined });
    if (!parsed.success) throw new BadRequestException('academicYearId must be a numeric id');
    const ctx = this.context.get();
    const res = await this.bus.request({
      targetPlugin: 'analytics',
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload: parsed.data.academicYearId ? { academicYearId: parsed.data.academicYearId } : {},
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'statistics failed');
    return res.payload as T;
  }

  @Get('overview')
  overview(@Query('academicYearId') academicYearId?: string) {
    return this.call<StatisticsOverview>('getStatisticsOverview', academicYearId);
  }

  @Get('enrollment')
  enrollment(@Query('academicYearId') academicYearId?: string) {
    return this.call<StatisticsEnrollment>('getStatisticsEnrollment', academicYearId);
  }

  @Get('teachers')
  teachers(@Query('academicYearId') academicYearId?: string) {
    return this.call<StatisticsTeachers>('getStatisticsTeachers', academicYearId);
  }

  @Get('grades')
  @Feature('grades')
  grades(@Query('academicYearId') academicYearId?: string) {
    return this.call<StatisticsGrades>('getStatisticsGrades', academicYearId);
  }

  @Get('attendance')
  @Feature('attendance')
  attendance(@Query('academicYearId') academicYearId?: string) {
    return this.call<StatisticsAttendance>('getStatisticsAttendance', academicYearId);
  }

  @Get('finance')
  @Feature('student-payments')
  finance(@Query('academicYearId') academicYearId?: string) {
    return this.call<StatisticsFinance>('getStatisticsFinance', academicYearId);
  }
}
