import { Controller, Get, Query, Res } from '@nestjs/common';
import { CoreClient } from '../core-client.service';

/**
 * Download a stored object by its HMAC token. There is no session: the token
 * (minted by core's getFileUrl, 15 minutes) is the capability, matching a
 * presigned object URL. A missing or forged token is a 404, not a hint.
 */
@Controller('storage')
export class StoredFileController {
  constructor(private readonly core: CoreClient) {}

  @Get('object')
  async download(
    @Query('token') token: string | undefined,
    @Res() res: { status(code: number): { send(body: string): void }; set(headers: Record<string, string>): void; send(body: Buffer): void },
  ) {
    if (!token) {
      res.status(404).send('not found');
      return;
    }
    try {
      const file = await this.core.downloadStoredObject(token);
      const bytes = Buffer.from(file.data, 'base64');
      const filename = (file.filename || 'file').replace(/[\r\n"]/g, '');
      res.set({
        'Content-Type': file.contentType || 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.send(bytes);
    } catch {
      res.status(404).send('not found');
    }
  }
}
