import { PluginModule } from '@eduscola/contracts';
import testPing from '@eduscola/plugin-test-ping';

/**
 * The plugin manifest of the running system — the single place that declares
 * which concrete plugins this deployment loads. In production this list would be
 * assembled from the tenants' entitlements / a plugin marketplace; in Phase 1 it
 * is just the test plugin. Core never sees this file.
 */
export const LOADED_PLUGINS: PluginModule[] = [testPing];
