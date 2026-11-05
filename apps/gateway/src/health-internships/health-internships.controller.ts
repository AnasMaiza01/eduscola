import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  InternalServerErrorException,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Res,
  UseGuards,
} from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { ScopeService } from '../scope/scope.service';
import { HealthPluginEnabledGuard } from './health-plugin-enabled.guard';

@Controller(['health-plugin', 'v1/health-university-internships/stages'])
@UseGuards(AuthGuard, FeatureGuard, HealthPluginEnabledGuard)
@Feature('internships')
export class HealthInternshipsController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly scope: ScopeService,
  ) {}

  private async call(operation: string, payload: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const ctx = this.context.get();
    const result = await this.bus.request({
      targetPlugin: 'health-internships',
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload,
    });
    if (result.ok) return result.payload ?? {};
    const message = result.error?.message ?? `${operation} failed`;
    if (message.includes('not found')) throw new NotFoundException(message);
    if (message.includes('already exists') || message.includes('duplicate key')) throw new BadRequestException(message);
    if (message.includes('required') || message.includes('invalid') || message.includes('quota')) throw new BadRequestException(message);
    if (message.includes('active placements')) throw new BadRequestException(message);
    if (message.includes('larger than')) throw new BadRequestException(message);
    throw new InternalServerErrorException(message);
  }

  private async downloadDocument(
    operation: string,
    payload: Record<string, unknown>,
    response: any,
  ): Promise<void> {
    const result = await this.call(operation, payload);
    const filename = String(result.filename ?? 'approval-document');
    const mimeType = String(result.mimeType ?? 'application/octet-stream');
    const dataBase64 = String(result.dataBase64 ?? '');
    if (!dataBase64) throw new NotFoundException('approval document not found');
    response.setHeader('Content-Type', mimeType);
    response.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'private, no-store');
    response.send(Buffer.from(dataBase64, 'base64'));
  }

  @Get('hospitals')
  async listHospitals(): Promise<Record<string, unknown>> {
    const role = this.context.get().role;
    if (!['Admin', 'Manager', 'Student'].includes(role ?? '')) {
      throw new ForbiddenException('Hospitals are available to Admins, Managers and Students.');
    }
    const scope = await this.scope.resolve();
    return this.call('listHospitals', {
      isStudent: scope.kind === 'student',
      studentId: scope.kind === 'student' ? scope.studentId ?? '' : '',
    });
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Get('regional-quotas')
  listRegionalQuotas(): Promise<Record<string, unknown>> {
    return this.call('listRegionalQuotas');
  }

  @UseGuards(RolesGuard)
  @Roles('Admin')
  @Put('regional-quotas/:region')
  setRegionalQuota(
    @Param('region') region: string,
    @Body() body: { maxQuota?: unknown },
  ): Promise<Record<string, unknown>> {
    return this.call('setRegionalQuota', { region, maxQuota: body.maxQuota });
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post('hospitals')
  createHospital(@Body() body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.call('createHospital', body);
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post('hospitals/seed-presets')
  seedPresets(): Promise<Record<string, unknown>> {
    return this.call('seedTunisiaPreset');
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Patch('hospitals/:id')
  updateHospital(@Param('id') id: string, @Body() body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.call('updateHospital', { ...body, id });
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Delete('hospitals/:id')
  deleteHospital(@Param('id') id: string): Promise<Record<string, unknown>> {
    return this.call('deleteHospital', { id });
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Put('hospitals/:id/convention-document')
  uploadHospitalConvention(
    @Param('id') hospitalId: string,
    @Body() body: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    return this.call('uploadHospitalConvention', { ...body, hospitalId });
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Get('hospitals/:id/convention-document')
  downloadHospitalConvention(@Param('id') hospitalId: string, @Res() response: any): Promise<void> {
    return this.downloadDocument('getHospitalConventionDocument', { hospitalId }, response);
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post('hospitals/:id/departments')
  createDepartment(@Param('id') hospitalId: string, @Body() body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.call('createDepartment', { ...body, hospitalId });
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Patch('hospitals/:id/departments/:deptId')
  updateDepartment(
    @Param('id') hospitalId: string,
    @Param('deptId') departmentId: string,
    @Body() body: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    return this.call('updateDepartment', { ...body, hospitalId, departmentId });
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Delete('hospitals/:id/departments/:deptId')
  deleteDepartment(
    @Param('id') hospitalId: string,
    @Param('deptId') departmentId: string,
  ): Promise<Record<string, unknown>> {
    return this.call('deleteDepartment', { hospitalId, departmentId });
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Put('hospitals/:id/departments/:deptId/authorization-document')
  uploadDepartmentAuthorization(
    @Param('id') hospitalId: string,
    @Param('deptId') departmentId: string,
    @Body() body: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    return this.call('uploadDepartmentAuthorization', { ...body, hospitalId, departmentId });
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Get('hospitals/:id/departments/:deptId/authorization-document')
  downloadDepartmentAuthorization(
    @Param('id') hospitalId: string,
    @Param('deptId') departmentId: string,
    @Res() response: any,
  ): Promise<void> {
    return this.downloadDocument('getDepartmentAuthorizationDocument', { hospitalId, departmentId }, response);
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Patch('student-clearance/:studentId')
  updateStudentClearance(
    @Param('studentId') studentId: string,
    @Body() body: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    return this.call('updateStudentClearance', { ...body, studentId });
  }

  /**
   * This route explicitly seeds the tenant's catalogue, so it is Admin/Manager
   * only despite its GET shape. Seeding is idempotent and only adds unapproved
   * hospitals and departments with zero capacity.
   */
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Get('hospitals/tunisia-preset')
  seedTunisiaPreset(): Promise<Record<string, unknown>> {
    return this.call('seedTunisiaPreset');
  }
}
