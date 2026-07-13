import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  InternalServerErrorException,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { ResponseEnvelope } from '@eduscola/contracts';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';

/**
 * ISO 21001 & Competency HTTP surface. Thin controllers forwarding to the
 * iso-competency plugin over the bus, all Enterprise-gated (@Feature('iso')).
 */
abstract class IsoBase {
  constructor(
    protected readonly bus: EventBus,
    protected readonly context: RequestContextService,
  ) {}

  protected call(operation: string, payload: Record<string, unknown>): Promise<ResponseEnvelope> {
    const ctx = this.context.get();
    return this.bus.request({ targetPlugin: 'iso-competency', operation, version: 1, tenantId: ctx.tenantId, source: 'gateway', correlationId: ctx.correlationId, payload });
  }

  protected fail(msg: string): never {
    if (msg.includes('not found')) throw new NotFoundException(msg);
    if (msg.includes('already exists')) throw new ConflictException(msg);
    throw new BadRequestException(msg);
  }

  protected async ok(operation: string, payload: Record<string, unknown>, errMsg: string) {
    const res = await this.call(operation, payload);
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? errMsg);
    return res.payload;
  }
}

// ---------------------------------------------------------- requirements -----
@Controller('iso/requirements')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('iso')
export class IsoRequirementsController extends IsoBase {
  constructor(bus: EventBus, context: RequestContextService) { super(bus, context); }

  @Get()
  async list(@Query('clause') clause?: string, @Query('status') status?: string, @Query('limit') limit?: string, @Query('offset') offset?: string) {
    return this.ok('reqList', { ...(clause ? { clause } : {}), ...(status ? { status } : {}), ...(limit ? { limit: Number(limit) } : {}), ...(offset ? { offset: Number(offset) } : {}) }, 'list failed');
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    const res = await this.call('reqGet', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    if (!(res.payload as { requirement?: unknown }).requirement) throw new NotFoundException('requirement not found');
    return res.payload;
  }

  @Post()
  async create(@Body() body: Record<string, unknown>) {
    const res = await this.call('reqCreate', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'create failed');
    return res.payload;
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('reqUpdate', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'update failed');
    return res.payload;
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    const res = await this.call('reqDelete', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'delete failed');
    return res.payload;
  }

  @Post(':id/evidence')
  async addEvidence(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('reqAddEvidence', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'add evidence failed');
    return res.payload;
  }
}

// ----------------------------------------------------------------- audits ----
@Controller('iso/audits')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('iso')
export class IsoAuditsController extends IsoBase {
  constructor(bus: EventBus, context: RequestContextService) { super(bus, context); }

  @Get()
  async list() { return this.ok('auditList', {}, 'list failed'); }

  @Get(':id')
  async get(@Param('id') id: string) {
    const res = await this.call('auditGet', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    if (!(res.payload as { audit?: unknown }).audit) throw new NotFoundException('audit not found');
    return res.payload;
  }

  @Post()
  async create(@Body() body: Record<string, unknown>) {
    const res = await this.call('auditCreate', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'create failed');
    return res.payload;
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('auditUpdate', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'update failed');
    return res.payload;
  }

  @Post(':id/complete')
  async complete(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('auditComplete', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'complete failed');
    return res.payload;
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    const res = await this.call('auditDelete', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'delete failed');
    return res.payload;
  }
}

// ----------------------------------------------------------- competencies ----
@Controller('iso/competencies')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('iso')
export class IsoCompetenciesController extends IsoBase {
  constructor(bus: EventBus, context: RequestContextService) { super(bus, context); }

  @Get()
  async list(@Query('category') category?: string, @Query('level') level?: string) {
    return this.ok('compList', { ...(category ? { category } : {}), ...(level ? { level } : {}) }, 'list failed');
  }

  @Get(':id/courses')
  async courses(@Param('id') id: string) {
    return this.ok('compGetCourses', { competencyId: id }, 'lookup failed');
  }

  @Get(':id/students')
  async students(@Param('id') id: string) {
    return this.ok('getCompetencyStudents', { competencyId: id }, 'lookup failed');
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    const res = await this.call('compGet', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    if (!(res.payload as { competency?: unknown }).competency) throw new NotFoundException('competency not found');
    return res.payload;
  }

  @Post()
  async create(@Body() body: Record<string, unknown>) {
    const res = await this.call('compCreate', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'create failed');
    return res.payload;
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('compUpdate', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'update failed');
    return res.payload;
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    const res = await this.call('compDelete', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'delete failed');
    return res.payload;
  }

  @Post(':id/map')
  async map(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('compMapCourse', { ...body, competencyId: id });
    if (!res.ok) return this.fail(res.error?.message ?? 'map failed');
    return res.payload;
  }

  @Delete(':id/map/:courseId')
  async unmap(@Param('id') id: string, @Param('courseId') courseId: string) {
    const res = await this.call('compUnmapCourse', { competencyId: id, courseId });
    if (!res.ok) return this.fail(res.error?.message ?? 'unmap failed');
    return res.payload;
  }
}

// ------------------------------------- compliance + students + by-course -----
@Controller('iso')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('iso')
export class IsoController extends IsoBase {
  constructor(bus: EventBus, context: RequestContextService) { super(bus, context); }

  @Get('compliance')
  async compliance() { return this.ok('reqSummary', {}, 'summary failed'); }

  @Get('courses/:courseId/competencies')
  async forCourse(@Param('courseId') courseId: string) { return this.ok('compForCourse', { courseId }, 'lookup failed'); }

  @Get('students/:id/competencies')
  async studentCompetencies(@Param('id') id: string) { return this.ok('getStudentCompetencies', { studentId: id }, 'lookup failed'); }

  @Post('students/:id/assess')
  async assess(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('assess', { ...body, studentId: id });
    if (!res.ok) return this.fail(res.error?.message ?? 'assess failed');
    return res.payload;
  }
}
