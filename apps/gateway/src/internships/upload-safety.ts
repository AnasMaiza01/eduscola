import { BadRequestException } from '@nestjs/common';

/**
 * Upload safety for internship paperwork.
 *
 * Files arrive as base64 in a JSON body and are stored as bytes. Nothing used to
 * look at what they were: a renamed script or HTML page was stored and then served
 * back from the API origin. We now check the CONTENT (magic bytes, never the
 * client-declared name or type), allow only the formats the paperwork actually
 * uses, and serve files back with a fixed content type, `nosniff`, and `attachment`
 * for anything a browser could execute or render as a page.
 */

export interface SniffedFile {
  mime: string;
  ext: 'pdf' | 'png' | 'jpg' | 'docx' | 'xlsx';
}

const ZIP_OFFICE_EXT: Record<string, SniffedFile> = {
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', ext: 'docx' },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: 'xlsx' },
};

/** Identify a file by its leading bytes. `filename` is only consulted to tell an OOXML zip from a plain one. */
export function sniffUpload(buf: Buffer, filename = ''): SniffedFile | null {
  if (buf.length < 4) return null;
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return { mime: 'application/pdf', ext: 'pdf' };
  if (buf[0] === 0x89 && buf.subarray(1, 4).toString('latin1') === 'PNG') return { mime: 'image/png', ext: 'png' };
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  // OOXML (docx / xlsx) is a zip: PK\x03\x04. A zip is only accepted when it claims an Office extension.
  if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
    const ext = filename.toLowerCase().split('.').pop() ?? '';
    return ZIP_OFFICE_EXT[ext] ?? null;
  }
  return null;
}

/** A filename safe to store and echo: no path, no control characters, bounded length. */
export function safeFilename(name: string): string {
  const base = String(name ?? '').split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f"<>|?*:]/g, '').trim().slice(0, 200);
  return cleaned || 'document';
}

export interface ValidatedUpload {
  buffer: Buffer;
  filename: string;
  file: SniffedFile;
}

/** Decode + validate an upload body. Throws a 400 with a message the SPA can show as-is. */
export function validateUpload(
  body: { filename?: unknown; base64?: unknown },
  allowed: ReadonlyArray<SniffedFile['ext']>,
  maxMb: number,
): ValidatedUpload {
  const filename = safeFilename(String(body?.filename ?? ''));
  const data = String(body?.base64 ?? '').trim();
  if (!data) throw new BadRequestException('filename and a base64 payload are required');
  // Checked on the text, before decoding: base64 is 4 characters per 3 bytes.
  if (data.length > Math.ceil((maxMb * 1024 * 1024 * 4) / 3) + 8) throw new BadRequestException(`the file is larger than ${maxMb} MB`);
  const buffer = Buffer.from(data, 'base64');
  // Buffer.from silently drops invalid characters; a round trip catches a corrupt payload.
  if (!buffer.length || buffer.toString('base64').replace(/=+$/, '') !== data.replace(/\s+/g, '').replace(/=+$/, '')) {
    throw new BadRequestException('the file could not be read');
  }
  const file = sniffUpload(buffer, filename);
  if (!file || !allowed.includes(file.ext)) {
    throw new BadRequestException(`unsupported file type — allowed: ${allowed.map((e) => e.toUpperCase()).join(', ')}`);
  }
  return { buffer, filename: nameMatchingContent(filename, file), file };
}

/** The extensions each sniffed format may carry. */
const EXTENSIONS: Record<SniffedFile['ext'], readonly string[]> = { pdf: ['pdf'], png: ['png'], jpg: ['jpg', 'jpeg'], docx: ['docx'], xlsx: ['xlsx'] };

/**
 * The name must say what the bytes are (QA M8: a PNG stored as « cahier_des_charges.exe », another as
 * « .pdf »). A name that claims another format is refused, so the student sees the mistake; a name with
 * no extension gets the real one.
 */
export function nameMatchingContent(filename: string, file: SniffedFile): string {
  const dot = filename.lastIndexOf('.');
  const ext = dot > 0 ? filename.slice(dot + 1).toLowerCase() : '';
  if (!ext) return `${filename}.${file.ext}`.slice(0, 200);
  if (EXTENSIONS[file.ext].includes(ext)) return filename;
  throw new BadRequestException(`the file name ends in .${ext.slice(0, 10)} but the file is a ${file.ext.toUpperCase()} — rename it or choose the right file`);
}

/** Headers for sending a stored file back: fixed type, nosniff, inline only for formats a browser shows safely. */
export function downloadHeaders(buf: Buffer, filename: string | null | undefined): Record<string, string> {
  const name = safeFilename(filename ?? 'document');
  const sniffed = sniffUpload(buf, name);
  const inline = sniffed && (sniffed.ext === 'pdf' || sniffed.ext === 'png' || sniffed.ext === 'jpg');
  return {
    'Content-Type': sniffed?.mime ?? 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`,
  };
}
