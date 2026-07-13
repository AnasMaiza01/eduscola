import { defineConfig } from 'prisma/config';
import { tenantUrl } from '../env';

export default defineConfig({
  schema: 'schema.prisma',
  migrations: { path: 'migrations' },
  datasource: { url: tenantUrl() },
});
