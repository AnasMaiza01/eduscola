import { randomUUID } from 'crypto';
import { mkdir, readdir, readFile, rename, writeFile } from 'fs/promises';
import * as path from 'path';
import { localDataDir } from '@eduscola/bus';

/**
 * Background work for a local installation that has no Redis.
 *
 * Each job is one JSON file under LOCAL_DATA_DIR/jobs. The file is the queue:
 * it survives a process restart, and a crash mid-job leaves it `running` so
 * the next start can run it again. Cloud keeps BullMQ; this queue is not
 * started unless the process is in local mode.
 */

export type LocalJobStatus = 'pending' | 'running' | 'done' | 'failed';

export interface LocalJob {
  id: string;
  queue: string;
  data: unknown;
  status: LocalJobStatus;
  result?: unknown;
  error?: string;
  createdAt: string;
  finishedAt?: string;
}

export type LocalJobHandler = (data: unknown) => Promise<unknown>;

export class FileJobQueue {
  constructor(private readonly dir: string) {}

  static fromDataDir(): FileJobQueue {
    return new FileJobQueue(path.join(localDataDir(), 'jobs'));
  }

  async enqueue(queue: string, data: unknown): Promise<string> {
    if (!/^[a-z][a-z0-9-]{0,40}$/.test(queue)) throw new Error('invalid job queue');
    await mkdir(this.dir, { recursive: true, mode: 0o750 });
    const id = randomUUID();
    const job: LocalJob = { id, queue, data, status: 'pending', createdAt: new Date().toISOString() };
    await this.write(job);
    return id;
  }

  async get(id: string): Promise<LocalJob | null> {
    try {
      return JSON.parse(await readFile(this.file(id), 'utf8')) as LocalJob;
    } catch {
      return null;
    }
  }

  /**
   * Run every pending job whose queue has a handler. Jobs already `running`
   * from a previous process are run again (the handler must tolerate that).
   * Returns how many jobs reached `done` or `failed` in this pass.
   */
  async process(handlers: Record<string, LocalJobHandler>): Promise<number> {
    await mkdir(this.dir, { recursive: true, mode: 0o750 });
    let names: string[];
    try {
      names = await readdir(this.dir);
    } catch {
      return 0;
    }
    let finished = 0;
    for (const name of names.sort()) {
      if (!name.endsWith('.json')) continue;
      const id = name.slice(0, -'.json'.length);
      const job = await this.get(id);
      if (!job || (job.status !== 'pending' && job.status !== 'running')) continue;
      const handler = handlers[job.queue];
      job.status = 'running';
      await this.write(job);
      try {
        if (!handler) throw new Error(`no handler for queue ${job.queue}`);
        job.result = await handler(job.data);
        job.status = 'done';
        delete job.error;
      } catch (err) {
        job.status = 'failed';
        job.error = (err as Error).message;
      }
      job.finishedAt = new Date().toISOString();
      await this.write(job);
      finished += 1;
    }
    return finished;
  }

  private file(id: string): string {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error('invalid job id');
    return path.join(this.dir, `${id}.json`);
  }

  private async write(job: LocalJob): Promise<void> {
    const target = this.file(job.id);
    const tmp = `${target}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(job), { mode: 0o640 });
    await rename(tmp, target);
  }
}
