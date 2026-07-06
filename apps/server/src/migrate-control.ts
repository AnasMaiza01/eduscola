import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule, MigrationRunner, loadDotenv } from '@eduscola/core';

/** Standalone: bring the control-plane schema up to date. */
async function main(): Promise<void> {
  loadDotenv(process.cwd());
  const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
  await app.get(MigrationRunner).runControlPlane();
  await app.close();
  // eslint-disable-next-line no-console
  console.log('✓ control-plane migrations up to date');
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error(err);
  process.exit(1);
});
