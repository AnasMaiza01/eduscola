import { defineConfig } from 'prisma/config';
import { tenantUrl, shadowTenantUrl } from '../env';

export default defineConfig({
  schema: 'schema.prisma',
  migrations: { path: 'migrations' },
  datasource: { url: tenantUrl(), shadowDatabaseUrl: shadowTenantUrl() },
});
