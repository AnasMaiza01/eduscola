/**
 * The state every integration suite starts from, on top of the migrated control plane: the schools
 * `acme` and `globex`, on the enterprise plan with every
 * plugin on (a suite that needs less sets it).
 *
 * globex's ids start at 1000001. On two fresh schemas both schools have a program 1, and then
 * "another school's program → 404" looks up the caller's own program: the isolation checks need
 * ids that exist in one school only.
 */
import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ControlPlaneRepo, Database, PlatformModule, PluginRuntime, ProvisioningService } from '@eduscola/core';
import type { PluginModule } from '@eduscola/contracts';
import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

const PLUGINS = resolve(__dirname, '../../plugins');
const plugins = readdirSync(PLUGINS)
  .filter((name) => existsSync(`${PLUGINS}/${name}/src/index.ts`))
  .map((name) => (require(`${PLUGINS}/${name}/src/index.ts`) as { default: PluginModule }).default);

@Module({ imports: [PlatformModule] })
class BaselineModule {}

async function main(): Promise<void> {
  const app = await NestFactory.create(BaselineModule, { logger: ['error'] });
  const repo = app.get(ControlPlaneRepo);
  const db = app.get(Database);
  const runtime = app.get(PluginRuntime);
  for (const plugin of plugins) await runtime.register(plugin);
  for (const [id, name] of [['acme', 'Acme Institute'], ['globex', 'Globex Academy']]) await app.get(ProvisioningService).provisionTenant(id, name);
  await Promise.all(['acme', 'globex'].map(async (id) => {
    await repo.updateSubscription(id, 'enterprise');
    const enabled = new Set<string>();
    const enable = async (pluginId: string): Promise<void> => {
      const manifest = plugins.find((p) => p.manifest.id === pluginId)!.manifest;
      if (enabled.has(pluginId)) return;
      enabled.add(pluginId);
      for (const dependency of [...(manifest.dependencies ?? []), ...(manifest.marketplace?.dependencies ?? [])]) await enable(dependency);
      await repo.grantEntitlement(id, manifest.entitlement);
      await runtime.enableForTenant(id, pluginId);
    };
    for (const { manifest } of plugins) await enable(manifest.id);
  }));
  const sequences = await db.tenantQueryForTenant<{ name: string }>(
    'globex', 'SELECT sequencename AS name FROM pg_sequences WHERE schemaname = current_schema()',
  );
  for (const { name } of sequences) await db.tenantQueryForTenant('globex', 'SELECT setval($1::regclass, 1000000)', [`"${name}"`]);
  console.log(`baseline ready (${sequences.length} globex sequences)`);
  await app.close();
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
