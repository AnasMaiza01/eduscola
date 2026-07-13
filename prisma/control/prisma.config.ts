import { defineConfig } from 'prisma/config';
import { controlUrl } from '../env';

export default defineConfig({
  schema: 'schema.prisma',
  migrations: { path: 'migrations' },
  datasource: { url: controlUrl() },
});
