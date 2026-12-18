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
import { CoreClient } from '../core-client.service';
import { tenantAppUrl } from '../auth/tenant-app-url';
import { healthEvaluationLinkMail } from './health-evaluation-mail';

@Controller(['health-plugin', 'v1/health-university-internships/stages'])
@UseGuards(AuthGuard, FeatureGuard, HealthPluginEnabledGuard)
@Feature('internships')
export class HealthInternshipsController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly scope: ScopeService,
    private readonly core: CoreClient,
  ) {}

  /**
   * The caller's own student record, from the verified session. Every "mine"
   * route goes through here: a student id is never read from the URL or the body,
   * and holding the `internships` write grant is not what authorises the route.
   */
  private async ownStudentId(): Promise<string> {
    if (this.context.get().role !== 'Student') throw new ForbiddenException('This action is for students.');
    const scope = await this.scope.resolve();
    if (scope.kind !== 'student' || !scope.studentId) {
      throw new ForbiddenException('No student record is linked to this account.');
    }
    return scope.studentId;
  }

  private async call(operation: string, payload: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const ctx = this.context.get();
    const result = await this.bus.request({
      targetPlugin: 'health-internships',
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      // `actor` goes last on purpose: a client-supplied `actor` in the body is overwritten.
      payload: { ...payload, actor: { id: ctx.userId ?? null, name: ctx.email ?? null } },
    });
    if (result.ok) return result.payload ?? {};
    const message = result.error?.message ?? `${operation} failed`;
    if (message.includes('not found')) throw new NotFoundException(message);
    if (message.includes('already exists') || message.includes('duplicate key')) throw new BadRequestException(message);
    if (message.includes('required') || message.includes('invalid') || message.includes('quota')) throw new BadRequestException(message);
    if (message.includes('active placements') || message.includes('is reached')) throw new BadRequestException(message);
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
  @Get('capacity-summary')
  capacitySummary(): Promise<Record<string, unknown>> {
    return this.call('capacity.summary');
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
  @Post('hospitals/:id/departments/:deptId/supervisors')
  createSupervisor(
    @Param('id') hospitalId: string,
    @Param('deptId') departmentId: string,
    @Body() body: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    return this.call('supervisors.create', { ...body, hospitalId, departmentId });
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Patch('hospitals/:id/departments/:deptId/supervisors/:supervisorId')
  updateSupervisor(
    @Param('id') hospitalId: string,
    @Param('deptId') departmentId: string,
    @Param('supervisorId') supervisorId: string,
    @Body() body: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    return this.call('supervisors.update', { ...body, hospitalId, departmentId, supervisorId });
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Delete('hospitals/:id/departments/:deptId/supervisors/:supervisorId')
  deleteSupervisor(
    @Param('id') hospitalId: string,
    @Param('deptId') departmentId: string,
    @Param('supervisorId') supervisorId: string,
  ): Promise<Record<string, unknown>> {
    return this.call('supervisors.delete', { hospitalId, departmentId, supervisorId });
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

  // --- Dossier sanitaire -----------------------------------------------------

  @Get('health-file/mine')
  async myHealthFile(): Promise<Record<string, unknown>> {
    return this.call('clearance.get', { studentId: await this.ownStudentId() });
  }

  @Put('health-file/mine')
  async saveMyHealthFile(@Body() body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.call('clearance.save', {
      rcPolicyNumber: body.rcPolicyNumber, rcExpiresAt: body.rcExpiresAt, studentId: await this.ownStudentId(),
    });
  }

  @Put('health-file/mine/documents/:kind')
  async uploadMyHealthDocument(@Param('kind') kind: string, @Body() body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.call('clearance.uploadDocument', {
      filename: body.filename, dataBase64: body.dataBase64, kind, studentId: await this.ownStudentId(),
    });
  }

  @Get('health-file/mine/documents/:kind')
  async downloadMyHealthDocument(@Param('kind') kind: string, @Res() response: any): Promise<void> {
    return this.downloadDocument('clearance.getDocument', { kind, studentId: await this.ownStudentId() }, response);
  }

  @Post('health-file/mine/submit')
  async submitMyHealthFile(): Promise<Record<string, unknown>> {
    return this.call('clearance.submit', { studentId: await this.ownStudentId() });
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Get('health-files')
  listHealthFiles(): Promise<Record<string, unknown>> {
    return this.call('clearance.list');
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Get('health-files/:studentId')
  getHealthFile(@Param('studentId') studentId: string): Promise<Record<string, unknown>> {
    return this.call('clearance.get', { studentId });
  }

  /** Staff files a paper dossier on the student's behalf; it still has to be verified afterwards. */
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Put('health-files/:studentId')
  saveHealthFile(@Param('studentId') studentId: string, @Body() body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.call('clearance.save', { rcPolicyNumber: body.rcPolicyNumber, rcExpiresAt: body.rcExpiresAt, studentId });
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Put('health-files/:studentId/documents/:kind')
  uploadHealthDocument(
    @Param('studentId') studentId: string,
    @Param('kind') kind: string,
    @Body() body: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    return this.call('clearance.uploadDocument', { filename: body.filename, dataBase64: body.dataBase64, kind, studentId });
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Get('health-files/:studentId/documents/:kind')
  downloadHealthDocument(@Param('studentId') studentId: string, @Param('kind') kind: string, @Res() response: any): Promise<void> {
    return this.downloadDocument('clearance.getDocument', { kind, studentId }, response);
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post('health-files/:studentId/review')
  reviewHealthFile(@Param('studentId') studentId: string, @Body() body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.call('clearance.review', { decision: body.decision, note: body.note, studentId });
  }

  // --- Placements (applications) ------------------------------------------------

  @Get('placements/mine')
  async myPlacements(): Promise<Record<string, unknown>> {
    return this.call('placements.mine', { studentId: await this.ownStudentId() });
  }

  @Post('placements')
  async applyForPlacement(@Body() body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.call('placements.apply', {
      hospitalId: body.hospitalId, departmentId: body.departmentId, motivation: body.motivation,
      studentId: await this.ownStudentId(),
    });
  }

  /** The office places a student (feedback #52); the student's own route above never reads a student id. */
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post('placements/assign')
  assignPlacement(@Body() body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.call('placements.assign', {
      studentId: body.studentId, hospitalId: body.hospitalId, departmentId: body.departmentId,
      note: body.note, startDate: body.startDate, endDate: body.endDate,
    });
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post('placements/assign-preview')
  previewAssignment(@Body() body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.call('placements.preview', {
      studentIds: body.studentIds, hospitalId: body.hospitalId, departmentId: body.departmentId,
      note: body.note, startDate: body.startDate, endDate: body.endDate,
    });
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post('placements/assign-many')
  assignMany(@Body() body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.call('placements.assignMany', {
      requestId: body.requestId, studentIds: body.studentIds, hospitalId: body.hospitalId,
      departmentId: body.departmentId, note: body.note, startDate: body.startDate, endDate: body.endDate,
    });
  }

  @Post('placements/:id/cancel')
  async cancelMyPlacement(@Param('id') id: string): Promise<Record<string, unknown>> {
    return this.call('placements.cancelMine', { id, studentId: await this.ownStudentId() });
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Get('placements')
  listPlacements(): Promise<Record<string, unknown>> {
    return this.call('placements.list');
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post('placements/:id/decision')
  decidePlacement(@Param('id') id: string, @Body() body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.call('placements.decide', {
      decision: body.decision, note: body.note, startDate: body.startDate, endDate: body.endDate, id,
    });
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Patch('placements/:id')
  updatePlacement(@Param('id') id: string, @Body() body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.call('placements.update', { startDate: body.startDate, endDate: body.endDate, status: body.status, id });
  }

  // --- Carnet d'évaluation ----------------------------------------------------

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Get('evaluation-criteria')
  listEvaluationCriteria(): Promise<Record<string, unknown>> {
    return this.call('criteria.list');
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post('evaluation-criteria')
  createEvaluationCriterion(@Body() body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.call('criteria.create', body);
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Patch('evaluation-criteria/:id')
  updateEvaluationCriterion(@Param('id') id: string, @Body() body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.call('criteria.update', { ...body, id });
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Delete('evaluation-criteria/:id')
  deleteEvaluationCriterion(@Param('id') id: string): Promise<Record<string, unknown>> {
    return this.call('criteria.delete', { id });
  }

  /** Staff reads any carnet; a student reads their own, once it has been submitted (the plugin checks both). */
  @Get('placements/:id/evaluation')
  async getEvaluation(@Param('id') id: string): Promise<Record<string, unknown>> {
    const role = this.context.get().role;
    if (role === 'Admin' || role === 'Manager') return this.call('evaluations.get', { placementId: id });
    return this.call('evaluations.get', { placementId: id, studentId: await this.ownStudentId() });
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Put('placements/:id/evaluation')
  saveEvaluation(@Param('id') id: string, @Body() body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.call('evaluations.save', {
      scores: body.scores, comment: body.comment, evaluatorName: body.evaluatorName, submit: body.submit, placementId: id,
    });
  }

  /**
   * Mints the hospital supervisor's link and mails it when an address is known.
   * The link is always returned as well, so staff can hand it over another way;
   * its host comes from server configuration, never from the request.
   */
  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post('placements/:id/evaluation-link')
  async createEvaluationLink(@Param('id') id: string, @Body() body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const link = await this.call('evaluations.createLink', { email: body?.email, placementId: id });
    const tenantId = this.context.get().tenantId;
    const url = `${tenantAppUrl(tenantId)}/stage-sante/evaluation/${String(link.token)}`;
    const email = typeof link.email === 'string' && link.email ? link.email : null;
    let emailed = false;
    if (email) {
      const mail = healthEvaluationLinkMail({
        url,
        supervisorName: (link.supervisorName as string | null) ?? null,
        studentName: (link.studentName as string | null) ?? null,
        hospitalName: (link.hospitalName as string | null) ?? null,
        departmentName: (link.departmentName as string | null) ?? null,
        expiresAt: String(link.expiresAt),
      });
      emailed = await this.core.sendMail({ to: email, ...mail, schoolCode: tenantId, lang: 'fr' }).catch(() => false);
    }
    return { url, expiresAt: link.expiresAt, email, emailed };
  }

  // --- Suivi pédagogique (staff only: the notes are never shown to the student) ---

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Get('placements/:id/follow-ups')
  listFollowUps(@Param('id') id: string): Promise<Record<string, unknown>> {
    return this.call('followUps.list', { placementId: id });
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post('placements/:id/follow-ups')
  createFollowUp(@Param('id') id: string, @Body() body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.call('followUps.create', { kind: body.kind, occurredOn: body.occurredOn, note: body.note, placementId: id });
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Delete('placements/:id/follow-ups/:entryId')
  deleteFollowUp(@Param('id') id: string, @Param('entryId') entryId: string): Promise<Record<string, unknown>> {
    return this.call('followUps.delete', { placementId: id, id: entryId });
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
