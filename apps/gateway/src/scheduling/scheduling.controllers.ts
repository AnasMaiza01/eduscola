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

/**
 * Scheduling HTTP surface — three thin controllers (Rooms, Calendar events,
 * Academic years) that all forward to the single `scheduling` plugin over the
 * bus, stamped with the tenant from the request context. No business logic here.
 */

/** Shared bus-call + error mapping for every scheduling route. */
abstract class SchedulingBase {
  constructor(
    protected readonly bus: EventBus,
    protected readonly context: RequestContextService,
  ) {}

  protected call(operation: string, payload: Record<string, unknown>): Promise<ResponseEnvelope> {
    const ctx = this.context.get();
    return this.bus.request({
      targetPlugin: 'scheduling',
      operation,
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload,
    });
  }

  protected fail(msg: string): never {
    if (msg.includes('not found')) throw new NotFoundException(msg);
    if (msg.includes('already exists')) throw new ConflictException(msg);
    throw new BadRequestException(msg);
  }
}

// ------------------------------------------------------------------ rooms ----
@Controller('rooms')
@UseGuards(AuthGuard)
export class RoomsController extends SchedulingBase {
  constructor(bus: EventBus, context: RequestContextService) {
    super(bus, context);
  }

  @Get()
  async list(@Query('search') search?: string, @Query('minCapacity') minCapacity?: string, @Query('limit') limit?: string, @Query('offset') offset?: string) {
    const res = await this.call('listRooms', {
      ...(search ? { search } : {}),
      ...(minCapacity ? { minCapacity: Number(minCapacity) } : {}),
      ...(limit ? { limit: Number(limit) } : {}),
      ...(offset ? { offset: Number(offset) } : {}),
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    return res.payload; // { rooms }
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    const res = await this.call('getRoom', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    if (!(res.payload as { room?: unknown }).room) throw new NotFoundException('room not found');
    return res.payload; // { room }
  }

  @Post()
  async create(@Body() body: Record<string, unknown>) {
    const res = await this.call('createRoom', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'create failed');
    return res.payload; // { room }
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('updateRoom', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'update failed');
    return res.payload; // { room }
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    const res = await this.call('deleteRoom', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'delete failed');
    return res.payload; // { id, deleted: true }
  }
}

// -------------------------------------------------------- calendar events ----
@Controller('calendar/events')
@UseGuards(AuthGuard)
export class CalendarController extends SchedulingBase {
  constructor(bus: EventBus, context: RequestContextService) {
    super(bus, context);
  }

  @Get()
  async list(@Query('from') from?: string, @Query('to') to?: string, @Query('type') type?: string, @Query('limit') limit?: string, @Query('offset') offset?: string) {
    const res = await this.call('listEvents', {
      ...(from ? { from } : {}),
      ...(to ? { to } : {}),
      ...(type ? { type } : {}),
      ...(limit ? { limit: Number(limit) } : {}),
      ...(offset ? { offset: Number(offset) } : {}),
    });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    return res.payload; // { events }
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    const res = await this.call('getEvent', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    if (!(res.payload as { event?: unknown }).event) throw new NotFoundException('event not found');
    return res.payload; // { event }
  }

  @Post()
  async create(@Body() body: Record<string, unknown>) {
    const res = await this.call('createEvent', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'create failed');
    return res.payload; // { event }
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('updateEvent', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'update failed');
    return res.payload; // { event }
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    const res = await this.call('deleteEvent', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'delete failed');
    return res.payload; // { id, deleted: true }
  }
}

// ---------------------------------------------------------- academic year ----
@Controller('academic-years')
@UseGuards(AuthGuard)
export class AcademicYearsController extends SchedulingBase {
  constructor(bus: EventBus, context: RequestContextService) {
    super(bus, context);
  }

  @Get()
  async list() {
    const res = await this.call('listYears', {});
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'list failed');
    return res.payload; // { years }
  }

  @Get('active')
  async active() {
    const res = await this.call('getActiveYear', {});
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'getActive failed');
    return res.payload; // { year } (may be null)
  }

  @Get(':id')
  async getById(@Param('id') id: string) {
    const res = await this.call('getYear', { id });
    if (!res.ok) throw new InternalServerErrorException(res.error?.message ?? 'lookup failed');
    if (!(res.payload as { year?: unknown }).year) throw new NotFoundException('academic year not found');
    return res.payload; // { year }
  }

  @Post()
  async create(@Body() body: Record<string, unknown>) {
    const res = await this.call('createYear', { ...body });
    if (!res.ok) return this.fail(res.error?.message ?? 'create failed');
    return res.payload; // { year }
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    const res = await this.call('updateYear', { ...body, id });
    if (!res.ok) return this.fail(res.error?.message ?? 'update failed');
    return res.payload; // { year }
  }

  @Delete(':id')
  async remove(@Param('id') id: string) {
    const res = await this.call('deleteYear', { id });
    if (!res.ok) return this.fail(res.error?.message ?? 'delete failed');
    return res.payload; // { id, deleted: true }
  }
}
