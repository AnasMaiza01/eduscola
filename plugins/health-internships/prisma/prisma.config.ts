import { defineConfig } from 'prisma/config';
import { shadowTenantUrl, tenantUrl } from '../../../prisma/env';

export default defineConfig({
  schema: 'schema.prisma',
  datasource: { url: tenantUrl(), shadowDatabaseUrl: shadowTenantUrl() },
});
