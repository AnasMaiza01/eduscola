import { defineConfig } from 'prisma/config';
import { controlUrl, shadowControlUrl } from '../env';

export default defineConfig({
  schema: 'schema.prisma',
  migrations: { path: 'migrations' },
  datasource: { url: controlUrl(), shadowDatabaseUrl: shadowControlUrl() },
});
