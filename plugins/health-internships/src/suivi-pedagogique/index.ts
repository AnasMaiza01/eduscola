import {
  CreateHealthFollowUpSchema,
  HEALTH_FOLLOW_UP_KINDS,
  HealthFollowUpEntry,
  HealthFollowUpKind,
  PluginRegistration,
  decryptField,
  encryptField,
} from '@eduscola/contracts';
import { actorOf, idOf } from '../shared';
import { activePlacement } from '../stages-sante/placements';

/**
 * Suivi pédagogique: the school's dated notes on a placement (visit, call,
 * incident, remark). Staff-only by design — the notes may concern the student's
 * conduct or the hospital, so they are stored encrypted and never returned to a
 * student. The overview itself is `placements.list` (stages-sante/placements.ts).
 */

interface EntryRow {
  id: string;
  placement_id: string;
  kind: string;
  occurred_on: string;
  note: string;
  author_name: string | null;
  created_at: Date | string;
}

function entryResponse(row: EntryRow): HealthFollowUpEntry {
  return {
    id: String(row.id),
    placementId: String(row.placement_id),
    kind: (HEALTH_FOLLOW_UP_KINDS as readonly string[]).includes(row.kind) ? (row.kind as HealthFollowUpKind) : 'remark',
    occurredOn: row.occurred_on,
    note: decryptField(row.note) ?? '',
    authorName: row.author_name,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

const ENTRY_COLUMNS = `id, placement_id, kind, to_char(occurred_on, 'YYYY-MM-DD') AS occurred_on, note, author_name, created_at`;

export function registerSuiviPedagogique(reg: PluginRegistration): void {
  reg.onRequest('followUps.list', 1, async (payload, ctx) => {
    const placementId = idOf((payload as { placementId?: unknown }).placementId, 'placement');
    const rows = await ctx.db.query<EntryRow>(
      `SELECT ${ENTRY_COLUMNS} FROM health_internships__followup_entry
        WHERE placement_id = $1 ORDER BY occurred_on DESC, id DESC`,
      [placementId],
    );
    return { entries: rows.map(entryResponse) };
  });

  reg.onRequest('followUps.create', 1, async (payload, ctx) => {
    const input = (payload ?? {}) as Record<string, unknown>;
    const placementId = idOf(input.placementId, 'placement');
    const parsed = CreateHealthFollowUpSchema.safeParse(input);
    if (!parsed.success) throw new Error('follow-up kind, date and note are required');
    await activePlacement(ctx.db, placementId);
    const actor = actorOf(payload);
    const rows = await ctx.db.query<EntryRow>(
      `INSERT INTO health_internships__followup_entry (placement_id, kind, occurred_on, note, author_id, author_name)
       VALUES ($1, $2, $3::date, $4, $5, $6)
       RETURNING ${ENTRY_COLUMNS}`,
      [placementId, parsed.data.kind, parsed.data.occurredOn, encryptField(parsed.data.note), actor.id, actor.name],
    );
    return { entry: entryResponse(rows[0]) };
  });

  reg.onRequest('followUps.delete', 1, async (payload, ctx) => {
    const input = (payload ?? {}) as Record<string, unknown>;
    const placementId = idOf(input.placementId, 'placement');
    const id = idOf(input.id, 'follow-up');
    const rows = await ctx.db.query(
      'DELETE FROM health_internships__followup_entry WHERE id = $1 AND placement_id = $2 RETURNING id',
      [id, placementId],
    );
    if (!rows.length) throw new Error('follow-up entry not found');
    return { ok: true };
  });
}
