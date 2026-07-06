import { PluginModule, PluginRegistration } from '@eduscola/contracts';

/**
 * test-ping — the smallest possible plugin that exercises every platform
 * guarantee, with zero business meaning:
 *
 *   - manifest ................ validated by contract enforcement at register()
 *   - migration ............... creates its own namespaced table per tenant
 *   - event consumer .......... consumes "ping.requested", writes to its table
 *                               (proving tenant-routed DB writes), emits "pong.emitted"
 *   - request/reply ........... serves the "ping" RPC synchronously
 *
 * It depends ONLY on @eduscola/contracts — never on core internals or another
 * plugin. That is what makes it a legitimate future microservice.
 */
const testPing: PluginModule = {
  manifest: {
    id: 'test-ping',
    name: 'Test Ping',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'test_ping' },
    publishes: [{ type: 'test-ping.pong.emitted', version: 1 }],
    subscribes: ['test-ping.ping.requested.v1'],
    rpc: [{ operation: 'ping', version: 1 }],
    entitlement: 'test-ping',
    migrations: [
      {
        id: '0001_ping_log',
        up: `CREATE TABLE IF NOT EXISTS test_ping__ping_log (
               id         BIGSERIAL PRIMARY KEY,
               message    TEXT NOT NULL,
               created_at TIMESTAMPTZ NOT NULL DEFAULT now()
             );`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    // Event consumer: state propagation path. Subscribes by logical type + version.
    reg.onEvent('test-ping.ping.requested', 1, async (payload, ctx) => {
      const message = String(payload.message ?? '');
      await ctx.db.query('INSERT INTO test_ping__ping_log (message) VALUES ($1)', [message]);
      ctx.logger.info('consumed ping.requested → logged + emitting pong', { message });
      await ctx.publish('test-ping.pong.emitted', 1, { echoed: message });
    });

    // Request/reply: synchronous query path.
    reg.onRequest('ping', 1, async (payload, ctx) => {
      ctx.logger.info('served ping RPC');
      return { pong: true, echo: payload.message ?? null, tenantId: ctx.tenantId };
    });
  },
};

export default testPing;
