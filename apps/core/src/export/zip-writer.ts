import { open, type FileHandle } from 'fs/promises';
import { promisify } from 'util';
import { createDeflateRaw, crc32, deflateRaw } from 'zlib';

const MAX32 = 0xffffffff;
const MAX16 = 0xffff;
const UTF8_NAMES = 0x0800;
const STORED = 0;
const DEFLATED = 8;
/** Below this, starting a compressor costs more than it saves. */
const MIN_DEFLATE_BYTES = 1024;
/** Small pieces are gathered up to this size before they are written. */
const BUFFER_BYTES = 1024 * 1024;
const deflateBuffer = promisify(deflateRaw) as (data: Buffer) => Promise<Buffer>;

interface Entry {
  name: Buffer;
  method: number;
  crc: number;
  compressed: number;
  size: number;
  offset: number;
}

/**
 * Minimal ZIP writer straight to a file: entries are deflated as they arrive, so the
 * memory used does not depend on the size of the archive. One entry at a time, each
 * under 4 GB; the archive itself may be larger or hold more than 65,535 entries (ZIP64).
 */
export class ZipWriter {
  private readonly entries: Entry[] = [];
  /** Size of the archive so far, `pending` included. */
  private position = 0;
  private pending: Buffer[] = [];
  private pendingBytes = 0;
  private readonly date = dosDate(new Date());

  private constructor(private readonly file: FileHandle) {}

  /** The file must not exist yet; only this user can read it. */
  static async create(path: string): Promise<ZipWriter> {
    return new ZipWriter(await open(path, 'wx', 0o600));
  }

  /** A file already in memory. */
  async addFile(name: string, data: Buffer): Promise<void> {
    const deflated = data.length >= MIN_DEFLATE_BYTES ? await deflateBuffer(data) : data;
    // Photos and PDFs are often compressed already.
    const body = deflated.length < data.length ? deflated : data;
    if (data.length >= MAX32) throw new Error(`"${name}" is too large for the archive`);
    const entry: Entry = {
      name: Buffer.from(name, 'utf8'), method: body === data ? STORED : DEFLATED, crc: crc32(data),
      compressed: body.length, size: data.length, offset: this.position,
    };
    await this.append(this.localHeader(entry));
    await this.append(body);
    this.entries.push(entry);
  }

  /** A file written as it is produced. */
  async add(name: string, chunks: AsyncIterable<Buffer | string> | Iterable<Buffer | string>): Promise<void> {
    const entry: Entry = { name: Buffer.from(name, 'utf8'), method: DEFLATED, crc: 0, compressed: 0, size: 0, offset: this.position };
    await this.append(this.localHeader(entry));
    const deflate = createDeflateRaw();
    const written = (async () => {
      for await (const out of deflate) {
        entry.compressed += (out as Buffer).length;
        await this.append(out as Buffer);
      }
    })();
    // Awaited below; without this an early failure would be an unhandled rejection.
    written.catch(() => undefined);
    try {
      for await (const chunk of chunks) {
        const data = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
        if (!data.length) continue;
        entry.crc = crc32(data, entry.crc);
        entry.size += data.length;
        if (!deflate.write(data)) await Promise.race([new Promise((resolve) => deflate.once('drain', resolve)), written]);
      }
      deflate.end();
      await written;
    } catch (err) {
      deflate.destroy();
      throw err;
    }
    if (entry.size >= MAX32 || entry.compressed >= MAX32) throw new Error(`"${name}" is too large for the archive`);
    // The sizes and checksum are only known now.
    await this.flush();
    await this.writeAt(this.localHeader(entry), entry.offset);
    this.entries.push(entry);
  }

  /** Write the directory and close; returns the size of the archive. */
  async finish(): Promise<number> {
    const start = this.position;
    for (const entry of this.entries) await this.append(this.directoryHeader(entry));
    const size = this.position - start;
    const count = this.entries.length;
    if (count >= MAX16 || start >= MAX32 || size >= MAX32) {
      const record = Buffer.alloc(56 + 20);
      record.writeUInt32LE(0x06064b50, 0);
      record.writeBigUInt64LE(44n, 4);
      record.writeUInt16LE(45, 12);
      record.writeUInt16LE(45, 14);
      record.writeBigUInt64LE(BigInt(count), 24);
      record.writeBigUInt64LE(BigInt(count), 32);
      record.writeBigUInt64LE(BigInt(size), 40);
      record.writeBigUInt64LE(BigInt(start), 48);
      record.writeUInt32LE(0x07064b50, 56);
      record.writeBigUInt64LE(BigInt(this.position), 64);
      record.writeUInt32LE(1, 72);
      await this.append(record);
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(Math.min(count, MAX16), 8);
    end.writeUInt16LE(Math.min(count, MAX16), 10);
    end.writeUInt32LE(Math.min(size, MAX32), 12);
    end.writeUInt32LE(Math.min(start, MAX32), 16);
    await this.append(end);
    await this.flush();
    await this.close();
    return this.position;
  }

  async close(): Promise<void> {
    await this.file.close().catch(() => undefined);
  }

  private async append(data: Buffer): Promise<void> {
    this.pending.push(data);
    this.pendingBytes += data.length;
    this.position += data.length;
    if (this.pendingBytes >= BUFFER_BYTES) await this.flush();
  }

  private async flush(): Promise<void> {
    if (!this.pendingBytes) return;
    const data = this.pending.length === 1 ? this.pending[0] : Buffer.concat(this.pending);
    const offset = this.position - this.pendingBytes;
    this.pending = [];
    this.pendingBytes = 0;
    await this.writeAt(data, offset);
  }

  private async writeAt(data: Buffer, offset: number): Promise<void> {
    for (let done = 0; done < data.length; ) {
      done += (await this.file.write(data, done, data.length - done, offset + done)).bytesWritten;
    }
  }

  private localHeader(entry: Entry): Buffer {
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(UTF8_NAMES, 6);
    header.writeUInt16LE(entry.method, 8);
    header.writeUInt32LE(this.date, 10);
    header.writeUInt32LE(entry.crc, 14);
    header.writeUInt32LE(entry.compressed, 18);
    header.writeUInt32LE(entry.size, 22);
    header.writeUInt16LE(entry.name.length, 26);
    return Buffer.concat([header, entry.name]);
  }

  private directoryHeader(entry: Entry): Buffer {
    const far = entry.offset >= MAX32;
    const extra = Buffer.alloc(far ? 12 : 0);
    if (far) {
      extra.writeUInt16LE(1, 0);
      extra.writeUInt16LE(8, 2);
      extra.writeBigUInt64LE(BigInt(entry.offset), 4);
    }
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(far ? 45 : 20, 4);
    header.writeUInt16LE(far ? 45 : 20, 6);
    header.writeUInt16LE(UTF8_NAMES, 8);
    header.writeUInt16LE(entry.method, 10);
    header.writeUInt32LE(this.date, 12);
    header.writeUInt32LE(entry.crc, 16);
    header.writeUInt32LE(entry.compressed, 20);
    header.writeUInt32LE(entry.size, 24);
    header.writeUInt16LE(entry.name.length, 28);
    header.writeUInt16LE(extra.length, 30);
    header.writeUInt32LE(far ? MAX32 : entry.offset, 42);
    return Buffer.concat([header, entry.name, extra]);
  }
}

/** MS-DOS time (low half) and date (high half). */
function dosDate(d: Date): number {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return ((date << 16) | time) >>> 0;
}
