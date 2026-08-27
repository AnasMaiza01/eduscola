import { unlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
for (const f of ['finances.db', 'finances.db-wal', 'finances.db-shm']) {
  try {
    unlinkSync(path.join(HERE, '..', '..', 'data', f));
  } catch {}
}
console.log('database deleted');
process.on('exit', () => {});
