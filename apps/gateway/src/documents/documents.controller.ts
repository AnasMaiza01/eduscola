import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  InternalServerErrorException,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { ScopeService } from '../scope/scope.service';
import { CoreClient } from '../core-client.service';
import { PdfService } from './pdf.service';

/**
 * Documents — document-type catalogue + student document requests (workflow in
 * the Documents plugin) and SERVER-SIDE PDF GENERATION: the controller gathers
 * data over the bus (students, transcripts, payments, attendance) and streams
 * a pdfkit-rendered document. Static routes (types, requests, pdf/:kind,
 * student/:id) are declared BEFORE dynamic :id routes.
 */
@Controller('documents')
@UseGuards(AuthGuard)
export class DocumentsController {
  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly scope: ScopeService,
    private readonly core: CoreClient,
    private readonly pdf: PdfService,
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
    if (!res.ok) this.fail(res.error?.message ?? `${operation} failed`);
    return res.payload as any;
  }

  private fail(msg: string): never {
    if (msg.includes('not found')) throw new NotFoundException(msg);
    if (msg.includes('already')) throw new BadRequestException(msg);
    if (msg.includes('failed') && !msg.includes('required') && !msg.includes('invalid')) throw new InternalServerErrorException(msg);
    throw new BadRequestException(msg);
  }

  // ------------------------------------------------------------ types ------
  @Get('types')
  listTypes() {
    return this.call('documents', 'listTypes', {}); // { types }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Post('types')
  createType(@Body() body: Record<string, unknown>) {
    return this.call('documents', 'createType', body);
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Patch('types/:id')
  updateType(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.call('documents', 'updateType', { ...body, id });
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Delete('types/:id')
  deleteType(@Param('id') id: string) {
    return this.call('documents', 'deleteType', { id });
  }

  // --------------------------------------------------------- requests ------
  @Get('requests')
  async listRequests(@Query('status') status?: string, @Query('studentId') studentId?: string) {
    const scope = await this.scope.resolve();
    if (studentId) this.scope.assertStudent(scope, studentId);
    const res = await this.call('documents', 'listRequests', { ...(status ? { status } : {}), ...(studentId ? { studentId } : {}) });
    // A scoped caller sees only their own / their children's / their roster's
    // requests — these carry PII (certificates, attestations), so filter hard.
    return { requests: this.scope.filterByStudent(scope, (res?.requests ?? []) as any[], 'studentId') };
  }

  @Post('requests')
  async request(@Body() body: Record<string, unknown>) {
    // A student may request a document for THEMSELVES (self-service); anyone
    // else's studentId requires staff reach.
    this.scope.assertStudent(await this.scope.resolve(), (body as { studentId?: unknown })?.studentId);
    return this.call('documents', 'request', body);
  }

  @Get('requests/student/:studentId')
  async byStudent(@Param('studentId') studentId: string) {
    this.scope.assertStudent(await this.scope.resolve(), studentId);
    return this.call('documents', 'getByStudent', { studentId }); // { requests }
  }

  @Get('requests/:id')
  async getRequest(@Param('id') id: string) {
    const res = await this.call('documents', 'getRequestById', { id });
    this.scope.assertStudent(await this.scope.resolve(), res?.request?.studentId);
    return res; // { request }
  }

  @UseGuards(RolesGuard)
  @Roles('Admin', 'Manager')
  @Patch('requests/:id/status')
  updateStatus(@Param('id') id: string, @Body() body: { status?: string }) {
    return this.call('documents', 'updateStatus', { id, status: body?.status });
  }

  // ---------------------------------------------------------- PDFs ---------
  /**
   * Render a document as PDF. Kinds: enrollment-certificate,
   * success-attestation, transcript (?transcriptId= or latest for student),
   * payment-receipt (?paymentId=), attendance-report.
   */
  @Get('pdf/:kind')
  async renderPdf(
    @Param('kind') kind: string,
    @Query('studentId') studentId: string | undefined,
    @Query('paymentId') paymentId: string | undefined,
    @Query('transcriptId') transcriptId: string | undefined,
    @Res() res: any,
  ) {
    const ctx = this.context.get();
    const tenant = await this.core.getTenantBranding(ctx.tenantId).catch(() => null);
    const header = { schoolName: (tenant as any)?.name ?? ctx.tenantId, tenantId: ctx.tenantId };

    // EVERY pdf kind renders one student's record (certificate, transcript,
    // receipt, attendance). Authorise BEFORE rendering: this endpoint used to
    // accept any studentId from any authenticated caller.
    const pdfScope = await this.scope.resolve();
    if (studentId) this.scope.assertStudent(pdfScope, studentId);

    const findStudent = async (): Promise<{ id: string; name: string; email?: string | null; programName?: string | null }> => {
      if (!studentId) throw new BadRequestException('studentId is required');
      const { students } = await this.call('students', 'list', {});
      const s = ((students as any[]) ?? []).find((x) => String(x.id) === String(studentId));
      if (!s) throw new NotFoundException('student not found');
      return s;
    };

    let buffer: Buffer;
    let filename: string;
    switch (kind) {
      case 'enrollment-certificate': {
        const s = await findStudent();
        buffer = await this.pdf.enrollmentCertificate(header, s);
        filename = `certificat-scolarite-${s.id}.pdf`;
        break;
      }
      case 'success-attestation': {
        const s = await findStudent();
        // Latest transcript (if any) provides the overall average.
        const { transcripts } = await this.call('transcripts', 'list', { studentId: s.id });
        const latest = ((transcripts as any[]) ?? [])[0];
        buffer = await this.pdf.successAttestation(header, s, latest?.data?.overallAverage ?? null);
        filename = `attestation-reussite-${s.id}.pdf`;
        break;
      }
      case 'transcript': {
        let transcript: any;
        if (transcriptId) {
          transcript = (await this.call('transcripts', 'getById', { id: transcriptId })).transcript;
        } else {
          const s = await findStudent();
          const { transcripts } = await this.call('transcripts', 'list', { studentId: s.id });
          transcript = ((transcripts as any[]) ?? [])[0];
          if (!transcript) throw new NotFoundException('no transcript generated for this student yet');
        }
        buffer = await this.pdf.transcript(header, { ...transcript.data, generatedAt: transcript.generatedAt });
        filename = `releve-notes-${transcript.id}.pdf`;
        break;
      }
      case 'payment-receipt': {
        if (!paymentId) throw new BadRequestException('paymentId is required');
        const { payment } = await this.call('payments', 'getById', { id: paymentId });
        buffer = await this.pdf.paymentReceipt(header, payment, payment.studentName ?? null);
        filename = `recu-paiement-${payment.id}.pdf`;
        break;
      }
      case 'attendance-report': {
        const s = await findStudent();
        const { sessions } = await this.call('attendance', 'getByStudent', { studentId: s.id });
        buffer = await this.pdf.attendanceReport(header, s.name, (sessions as any[]) ?? []);
        filename = `releve-assiduite-${s.id}.pdf`;
        break;
      }
      default:
        throw new BadRequestException(`unknown pdf kind: ${kind}`);
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
    res.end(buffer);
  }
}
