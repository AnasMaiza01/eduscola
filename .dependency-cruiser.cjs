/**
 * Module-boundary enforcement — the mechanical guardrail behind the
 * modular-monolith / microservices-ready design.
 *
 * These rules are what stop the monolith from rotting: a plugin may NEVER
 * import another plugin, and NEVER reach into core internals. Plugins depend
 * only on the published contract surface (@eduscola/contracts) and the core
 * SDK boundary (@eduscola/core). Core may never import a plugin.
 */
module.exports = {
  forbidden: [
    {
      name: 'no-plugin-to-plugin',
      comment: 'A plugin must not import another plugin. Communicate via events / request-reply.',
      severity: 'error',
      from: { path: '^plugins/([^/]+)/' },
      to: {
        path: '^plugins/([^/]+)/',
        pathNot: [
          // allow a plugin to import within itself
          '^plugins/$1/',
        ],
      },
    },
    {
      name: 'no-core-to-plugin',
      comment: 'Core is a platform. It must never depend on a business plugin.',
      severity: 'error',
      from: { path: '^apps/core/' },
      to: { path: '^plugins/' },
    },
    {
      name: 'no-plugin-to-core',
      comment:
        'A plugin must not import core. It depends only on @eduscola/contracts; the bus/db/logger reach it via the injected PluginExecutionContext. This keeps every plugin a drop-in, independently portable unit.',
      severity: 'error',
      from: { path: '^plugins/' },
      to: { path: '^apps/core/' },
    },
    {
      name: 'no-plugin-direct-database-drivers',
      comment: 'Plugins access tenant data only through the injected PluginExecutionContext database contract.',
      severity: 'error',
      from: { path: '^plugins/' },
      to: {
        path: '^(pg|pg-pool|postgres|@prisma/client|@prisma/adapter-pg|typeorm|sequelize|knex|drizzle-orm|mysql2|better-sqlite3|sqlite3)(/|$)',
      },
    },
    {
      name: 'contracts-are-leaf',
      comment: 'The contracts package is the shared leaf. It must not depend on core or plugins.',
      severity: 'error',
      from: { path: '^packages/contracts/' },
      to: { path: '^(apps|plugins)/' },
    },
    {
      name: 'bus-is-shared-leaf',
      comment:
        'The bus package is the shared communication layer. It may depend on contracts only — never on an app or a plugin.',
      severity: 'error',
      from: { path: '^packages/bus/' },
      to: { path: '^(apps|plugins)/' },
    },
    {
      name: 'gateway-decoupled-from-core',
      comment:
        'MICROSERVICES SEAM: the gateway is an independently deployable service. It must NOT import core or any plugin — it talks to them exclusively over @eduscola/bus (RPC/events).',
      severity: 'error',
      from: { path: '^apps/gateway/' },
      to: { path: '^(apps/core|plugins)/' },
    },
    {
      name: 'no-circular',
      comment: 'No circular dependencies.',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    // The frontends (apps/web, apps/admin) are browser apps that talk to the
    // backend ONLY over HTTP — they share no code imports, so they're outside
    // these backend rules.
    exclude: { path: '^apps/(web|admin)/' },
    doNotFollow: { path: 'node_modules' },
    tsConfig: { fileName: 'tsconfig.json' },
    tsPreCompilationDeps: true,
    combinedDependencies: true,
  },
};
