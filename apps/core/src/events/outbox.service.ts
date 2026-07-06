import { Injectable } from '@nestjs/common';
import { PoolClient } from 'pg';
import { EventEnvelope } from '@eduscola/contracts';
import { Database } from '../database/database.service';
import { EventBus, LoggerService } from '@eduscola/bus';

/**
 * Transactional outbox foundation. A plugin that changes state and needs to
 * announce it writes BOTH the state change and the outbox row in one tenant
 * transaction; the relay then publishes to the backbone. This closes the
 * dual-write gap (DB commit vs. broker publish) that otherwise loses or
 * duplicates events under failure — the backbone is at-least-once, so consumers
 * stay idempotent and the outbox guarantees the "at least".
 */
@Injectable()
export class OutboxService {
  private readonly log;

  constructor(
    private readonly db: Database,
    private readonly bus: EventBus,
    logger: LoggerService,
  ) {
    this.log = logger.forComponent('outbox');
  }

  /** Enqueue within an existing tenant transaction (outbox resolves to control schema). */
  async enqueue(client: PoolClient, subject: string, envelope: EventEnvelope): Promise<void> {
    await client.query(
      `INSERT INTO outbox (id, subject, envelope, status) VALUES ($1,$2,$3,'pending')`,
      [envelope.id, subject, JSON.stringify(envelope)],
    );
  }

  /** Relay pending outbox rows to the backbone. Idempotent-safe to call on a timer. */
  async relayPending(limit = 100): Promise<number> {
    const rows = await this.db.controlQuery<{ id: string; subject: string; envelope: EventEnvelope }>(
      `SELECT id, subject, envelope FROM outbox WHERE status='pending' ORDER BY created_at LIMIT $1`,
      [limit],
    );
    let relayed = 0;
    for (const row of rows) {
      await this.bus.publishEnvelope(row.subject, row.envelope);
      await this.db.controlQuery(
        `UPDATE outbox SET status='relayed', relayed_at=now() WHERE id=$1`,
        [row.id],
      );
      relayed++;
    }
    if (relayed) this.log.info('outbox relayed', { count: relayed });
    return relayed;
  }
}
