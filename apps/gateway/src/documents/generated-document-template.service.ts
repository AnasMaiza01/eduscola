import { BadRequestException, Injectable, InternalServerErrorException, Logger } from '@nestjs/common';
import { EventBus, RequestContextService } from '@eduscola/bus';
import { DocumentTemplateKind } from '@eduscola/contracts';
import { CoreClient } from '../core-client.service';
import { TemplateRenderer } from './template-renderer.service';

export interface LoadedGeneratedTemplate {
  kind: DocumentTemplateKind;
  filename: string;
  fileType: 'docx' | 'pdf';
  dataBase64: string;
  placeholders: string[];
}

@Injectable()
export class GeneratedDocumentTemplateService {
  private readonly logger = new Logger(GeneratedDocumentTemplateService.name);

  constructor(
    private readonly bus: EventBus,
    private readonly context: RequestContextService,
    private readonly core: CoreClient,
    private readonly renderer: TemplateRenderer,
  ) {}

  async render(
    kind: DocumentTemplateKind,
    data: Record<string, unknown>,
    logoDataUri?: string | null,
  ): Promise<{ buffer: Buffer; filename: string } | null> {
    const loaded = await this.load(kind);
    return loaded ? this.renderLoaded(loaded, data, logoDataUri) : null;
  }

  /**
   * The academic year whose templates apply (feedback #694): the year being browsed
   * (X-Academic-Year), else the school's active year; null when the school has no year.
   * Sent as `yearId`, NOT `academicYearId`: the template tables are shared and the call must
   * not be routed to another year's schema.
   */
  async yearId(): Promise<string | null> {
    const ctx = this.context.get();
    if (ctx.academicYearId) return String(ctx.academicYearId);
    const res = await this.bus.request({
      targetPlugin: 'scheduling',
      operation: 'getActiveYear',
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload: {},
    });
    const id = res.ok ? (res.payload as { year?: { id?: unknown } | null }).year?.id : null;
    return id != null && String(id).trim() ? String(id) : null;
  }

  /** The template in force for this kind (the year's own, else the school-wide one), or null. */
  async load(kind: DocumentTemplateKind): Promise<LoadedGeneratedTemplate | null> {
    const ctx = this.context.get();
    if (!(await this.core.checkFeature(ctx.tenantId, 'documents'))) return null;
    const yearId = await this.yearId();
    const response = await this.bus.request({
      targetPlugin: 'documents',
      operation: 'getGeneratedTemplate',
      version: 1,
      tenantId: ctx.tenantId,
      source: 'gateway',
      correlationId: ctx.correlationId,
      payload: { kind, ...(yearId ? { yearId } : {}) },
    });
    if (!response.ok) {
      if (response.error?.code === 'PLUGIN_DISABLED' || response.error?.code === 'NO_RESPONDER') return null;
      this.logger.error(`generated template lookup failed for "${kind}": ${response.error?.message ?? 'unknown error'}`);
      throw new InternalServerErrorException(`Unable to load the generated-document template for "${kind}".`);
    }

    const template = (response.payload as {
      template?: { filename: string; fileType: 'docx' | 'pdf'; dataBase64: string; placeholders?: string[] } | null;
    }).template;
    if (!template) return null;
    return { kind, filename: template.filename, fileType: template.fileType, dataBase64: template.dataBase64, placeholders: template.placeholders ?? [] };
  }

  async renderLoaded(
    template: LoadedGeneratedTemplate,
    data: Record<string, unknown>,
    logoDataUri?: string | null,
  ): Promise<{ buffer: Buffer; filename: string }> {
    const ctx = this.context.get();
    const kind = template.kind;
    try {
      const source = Buffer.from(template.dataBase64, 'base64');
      const tenant = await this.core.getTenantBranding(ctx.tenantId).catch(() => null);
      const templateData = {
        schoolName: (tenant as { name?: string } | null)?.name ?? ctx.tenantId,
        printDate: new Date().toISOString().slice(0, 10),
        ...data,
      };
      const buffer =
        template.fileType === 'docx'
          ? await this.renderer.renderDocxTemplate(source, templateData, logoDataUri)
          : await this.renderer.renderPdfFormTemplate(source, templateData, logoDataUri);
      return { buffer, filename: template.filename };
    } catch (error) {
      this.logger.warn(`generated template "${template.filename}" for "${kind}" failed: ${(error as Error).message}`);
      throw new BadRequestException(
        `Le modèle « ${template.filename} » n'a pas pu être généré : ${(error as Error).message}. Vérifiez les champs du modèle.`,
      );
    }
  }
}
