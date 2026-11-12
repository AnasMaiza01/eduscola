import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  MessageResponse,
  MessageAttachment,
  SendMessageSchema,
  MAX_MESSAGE_ATTACHMENT_BYTES,
  MAX_AUDIENCE_RECIPIENTS,
} from '@eduscola/contracts';

/**
 * Messages — internal user-to-user mail (iteam/Audexy "Messagerie" parity).
 *
 * One table, one row per message. Sender and recipient are login EMAILS (the
 * same identity the portals use) — no user↔profile DB link, no cross-plugin FK.
 * Threads chain through parent_message_id (in-plugin FK, SET NULL on delete of
 * the parent row). Read/star/archive/delete are PER SIDE: the recipient's flags
 * live in is_read / recipient_* columns, the sender's in sender_* columns, so
 * one user archiving or deleting never affects the other side's view.
 * Attachments are small data-URI blobs in JSONB (size capped in the contract).
 * Isolation is by SCHEMA: rows live in t_<tenant>.messages__message.
 */

interface MessageRow {
  id: string;
  sender_email: string;
  sender_name: string | null;
  recipient_email: string;
  recipient_name: string | null;
  subject: string;
  body: string;
  parent_message_id: string | null;
  attachments: MessageAttachment[];
  is_read: boolean;
  recipient_starred: boolean;
  recipient_archived: boolean;
  recipient_deleted: boolean;
  sender_starred: boolean;
  sender_archived: boolean;
  sender_deleted: boolean;
  created_at: string;
  audience_batch_id: string | null;
  audience_label: string | null;
}

const COLUMNS = `id, sender_email, sender_name, recipient_email, recipient_name, subject, body,
  parent_message_id, attachments, is_read, recipient_starred, recipient_archived, recipient_deleted,
  sender_starred, sender_archived, sender_deleted, created_at, audience_batch_id, audience_label`;

/** Map a row to the caller's view — star/archive flags depend on which side the caller is. */
const toMessage = (r: MessageRow, callerEmail: string): MessageResponse => {
  const isRecipient = r.recipient_email === callerEmail;
  return {
    id: r.id,
    senderEmail: r.sender_email,
    senderName: r.sender_name,
    recipientEmail: r.recipient_email,
    recipientName: r.recipient_name,
    subject: r.subject,
    body: r.body,
    parentMessageId: r.parent_message_id,
    attachments: Array.isArray(r.attachments) ? r.attachments : [],
    isRead: r.is_read,
    starred: isRecipient ? r.recipient_starred : r.sender_starred,
    archived: isRecipient ? r.recipient_archived : r.sender_archived,
    createdAt: r.created_at,
    audienceLabel: r.audience_label,
  };
};

const emailOf = (payload: unknown, key = 'callerEmail'): string => {
  const email = String((payload as Record<string, unknown>)[key] ?? '').trim().toLowerCase();
  if (!email) throw new Error(`${key} is required`);
  return email;
};
const idOf = (payload: unknown): string => {
  const id = String((payload as { id?: unknown }).id ?? '').trim();
  if (!id) throw new Error('id is required');
  return id;
};

const messages: PluginModule = {
  manifest: {
    id: 'messages',
    name: 'Messages',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'messages' },
    publishes: [
      { type: 'messages.message.sent', version: 1 },
      { type: 'messages.message.read', version: 1 },
    ],
    subscribes: [],
    rpc: [
      { operation: 'send', version: 1 },
      { operation: 'sendToMany', version: 1 },
      { operation: 'inbox', version: 1 },
      { operation: 'sent', version: 1 },
      { operation: 'getById', version: 1 },
      { operation: 'getThread', version: 1 },
      { operation: 'markRead', version: 1 },
      { operation: 'setStarred', version: 1 },
      { operation: 'setArchived', version: 1 },
      { operation: 'delete', version: 1 },
      { operation: 'unreadCount', version: 1 },
    ],
    entitlement: 'messages',
    migrations: [
      {
        id: '0001_message',
        up: `
          CREATE TABLE IF NOT EXISTS messages__message (
            id                 BIGSERIAL PRIMARY KEY,
            sender_email       TEXT NOT NULL,
            sender_name        TEXT,
            recipient_email    TEXT NOT NULL,
            recipient_name     TEXT,
            subject            TEXT NOT NULL,
            body               TEXT NOT NULL,
            parent_message_id  BIGINT REFERENCES messages__message(id) ON DELETE SET NULL,
            attachments        JSONB NOT NULL DEFAULT '[]',
            is_read            BOOLEAN NOT NULL DEFAULT false,
            recipient_starred  BOOLEAN NOT NULL DEFAULT false,
            recipient_archived BOOLEAN NOT NULL DEFAULT false,
            recipient_deleted  BOOLEAN NOT NULL DEFAULT false,
            sender_starred     BOOLEAN NOT NULL DEFAULT false,
            sender_archived    BOOLEAN NOT NULL DEFAULT false,
            sender_deleted     BOOLEAN NOT NULL DEFAULT false,
            created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
          );
          CREATE INDEX IF NOT EXISTS messages__message_recipient_idx ON messages__message (recipient_email);
          CREATE INDEX IF NOT EXISTS messages__message_sender_idx ON messages__message (sender_email);`,
        down: 'DROP TABLE IF EXISTS messages__message;',
      },
      {
        /*
         * Audience sends (a class, a programme, every parent of a class).
         *
         * Deliberately NOT a new "group message" entity: a send to an audience
         * fans out to one ORDINARY row per recipient, so every read path here
         * — inbox, thread, per-side read/star/archive/delete — keeps working
         * untouched, and each recipient can file their copy independently.
         * The batch id only exists so the SENDER's list can collapse the copies
         * back into the one thing they actually did.
         */
        id: '0002_audience',
        up: `
          ALTER TABLE messages__message
            ADD COLUMN IF NOT EXISTS audience_batch_id TEXT,
            ADD COLUMN IF NOT EXISTS audience_label    TEXT;
          CREATE INDEX IF NOT EXISTS messages__message_batch_idx
            ON messages__message (sender_email, audience_batch_id);`,
        down: `
          ALTER TABLE messages__message
            DROP COLUMN IF EXISTS audience_batch_id,
            DROP COLUMN IF EXISTS audience_label;`,
      },
    ],
  },

  register(reg: PluginRegistration): void {
    const fetchRow = async (ctx: PluginExecutionContext, id: string): Promise<MessageRow | null> =>
      (await ctx.db.query<MessageRow>(`SELECT ${COLUMNS} FROM messages__message WHERE id = $1`, [id]))[0] ?? null;

    /** A message is visible to its sender or recipient only (and not soft-deleted on that side). */
    const visibleTo = (r: MessageRow, email: string): boolean =>
      (r.recipient_email === email && !r.recipient_deleted) || (r.sender_email === email && !r.sender_deleted);

    reg.onRequest('send', 1, async (payload, ctx) => {
      const senderEmail = emailOf(payload, 'senderEmail');
      const senderName = String((payload as { senderName?: unknown }).senderName ?? '').trim() || null;
      const parsed = SendMessageSchema.safeParse(payload);
      if (!parsed.success) throw new Error('recipientEmail, subject and body are required');
      const m = parsed.data;
      for (const a of m.attachments ?? []) {
        if ((a as any).kind === 'document-request') {
          if (!String((a as any).requestId ?? '').trim()) throw new Error('attachment document request is required');
          continue;
        }
        const dataUri = String((a as any).dataUri ?? '');
        if (!dataUri) throw new Error('attachment data is required');
        if (dataUri.length > MAX_MESSAGE_ATTACHMENT_BYTES * 1.4) throw new Error('attachment too large (max 512KB each)');
      }
      const id = await ctx.tx(async (t) => {
        let parentId: string | null = null;
        if (m.parentMessageId) {
          const parent = await t.query<{ id: string }>('SELECT id FROM messages__message WHERE id = $1', [m.parentMessageId]);
          if (!parent[0]) throw new Error('parent message not found');
          parentId = parent[0].id;
        }
        const rows = await t.query<{ id: string }>(
          `INSERT INTO messages__message
             (sender_email, sender_name, recipient_email, recipient_name, subject, body, parent_message_id, attachments)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)
           RETURNING id`,
          [
            senderEmail,
            senderName,
            m.recipientEmail.trim().toLowerCase(),
            m.recipientName?.trim() ?? null,
            m.subject.trim(),
            m.body,
            parentId,
            JSON.stringify(m.attachments ?? []),
          ],
        );
        t.emit('messages.message.sent', 1, { id: rows[0].id, senderEmail, recipientEmail: m.recipientEmail.trim().toLowerCase() });
        return rows[0].id;
      });
      ctx.logger.info('message sent', { id });
      return { message: toMessage((await fetchRow(ctx, id))!, senderEmail) };
    });

    /**
     * One message, many recipients — the same mail, fanned out.
     *
     * The gateway resolves an audience ("this class", "every parent of this
     * programme") to concrete emails and enforces who may address it; this op
     * only writes what it is given. Every copy is an ORDINARY message row, so
     * recipients read, star, archive, reply and delete exactly as they would a
     * 1:1 mail and never learn who else was on the list. They share an
     * `audience_batch_id` purely so the SENDER's list can show one entry.
     *
     * Each copy emits `messages.message.sent`, which is what makes recipients
     * get their usual "you have a new message" email — the cap is re-checked
     * here rather than trusted from the caller, because that event is also the
     * thing that turns a mistake into a mail storm.
     */
    reg.onRequest('sendToMany', 1, async (payload, ctx) => {
      const senderEmail = emailOf(payload, 'senderEmail');
      const senderName = String((payload as { senderName?: unknown }).senderName ?? '').trim() || null;
      const p = payload as {
        recipients?: Array<{ email?: unknown; name?: unknown }>;
        subject?: unknown;
        body?: unknown;
        attachments?: MessageAttachment[];
        audienceLabel?: unknown;
      };
      const subject = String(p.subject ?? '').trim();
      const body = String(p.body ?? '');
      const audienceLabel = String(p.audienceLabel ?? '').trim();
      if (!subject || !body) throw new Error('subject and body are required');
      if (!audienceLabel) throw new Error('audienceLabel is required');

      // De-duplicate: a parent of two children in the same class is one person.
      const seen = new Set<string>();
      const recipients: Array<{ email: string; name: string | null }> = [];
      for (const r of p.recipients ?? []) {
        const email = String(r?.email ?? '').trim().toLowerCase();
        if (!email || email === senderEmail || seen.has(email)) continue;
        seen.add(email);
        recipients.push({ email, name: String(r?.name ?? '').trim() || null });
      }
      if (recipients.length === 0) throw new Error('this audience currently has nobody to write to');
      if (recipients.length > MAX_AUDIENCE_RECIPIENTS) {
        throw new Error(`this audience has ${recipients.length} members, above the ${MAX_AUDIENCE_RECIPIENTS} allowed in one send`);
      }
      for (const a of p.attachments ?? []) {
        if ((a as any).kind === 'document-request') {
          if (!String((a as any).requestId ?? '').trim()) throw new Error('attachment document request is required');
          continue;
        }
        const dataUri = String((a as any).dataUri ?? '');
        if (!dataUri) throw new Error('attachment data is required');
        if (dataUri.length > MAX_MESSAGE_ATTACHMENT_BYTES * 1.4) throw new Error('attachment too large (max 512KB each)');
      }

      const batchId = `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
      const attachmentsJson = JSON.stringify(p.attachments ?? []);
      // One transaction: either the whole audience is written or none of it is,
      // so a partial send can never leave half a class informed.
      await ctx.tx(async (t) => {
        for (const r of recipients) {
          const rows = await t.query<{ id: string }>(
            `INSERT INTO messages__message
               (sender_email, sender_name, recipient_email, recipient_name, subject, body, attachments,
                audience_batch_id, audience_label)
             VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)
             RETURNING id`,
            [senderEmail, senderName, r.email, r.name, subject, body, attachmentsJson, batchId, audienceLabel],
          );
          t.emit('messages.message.sent', 1, { id: rows[0].id, senderEmail, recipientEmail: r.email });
        }
      });
      ctx.logger.info('audience message sent', { batchId, recipients: recipients.length, audienceLabel });
      return { result: { batchId, audienceLabel, recipientCount: recipients.length } };
    });

    // folder: 'inbox' (default, non-archived) | 'archived' | 'starred'
    reg.onRequest('inbox', 1, async (payload, ctx) => {
      const email = emailOf(payload);
      const folder = String((payload as { folder?: unknown }).folder ?? 'inbox');
      let cond = 'NOT recipient_archived';
      if (folder === 'archived') cond = 'recipient_archived';
      if (folder === 'starred') cond = 'recipient_starred';
      const rows = await ctx.db.query<MessageRow>(
        `SELECT ${COLUMNS} FROM messages__message
          WHERE recipient_email = $1 AND NOT recipient_deleted AND ${cond}
          ORDER BY id DESC`,
        [email],
      );
      return { messages: rows.map((r) => toMessage(r, email)) };
    });

    /**
     * The sender's own list, with audience sends collapsed.
     *
     * Writing to a class of thirty is ONE thing the user did, and showing it as
     * thirty identical rows would bury every other message they ever sent. The
     * copies are folded back into their newest row, which carries the audience
     * label and how many people it reached; a 1:1 message has no batch id and
     * is untouched.
     */
    reg.onRequest('sent', 1, async (payload, ctx) => {
      const email = emailOf(payload);
      const rows = await ctx.db.query<MessageRow>(
        `SELECT ${COLUMNS} FROM messages__message
          WHERE sender_email = $1 AND NOT sender_deleted AND NOT sender_archived
          ORDER BY id DESC`,
        [email],
      );
      const counts = new Map<string, number>();
      for (const r of rows) {
        if (r.audience_batch_id) counts.set(r.audience_batch_id, (counts.get(r.audience_batch_id) ?? 0) + 1);
      }
      const emitted = new Set<string>();
      const messages: MessageResponse[] = [];
      for (const r of rows) {
        if (r.audience_batch_id) {
          if (emitted.has(r.audience_batch_id)) continue;
          emitted.add(r.audience_batch_id);
          messages.push({ ...toMessage(r, email), recipientCount: counts.get(r.audience_batch_id) });
        } else {
          messages.push(toMessage(r, email));
        }
      }
      return { messages };
    });

    reg.onRequest('getById', 1, async (payload, ctx) => {
      const email = emailOf(payload);
      const row = await fetchRow(ctx, idOf(payload));
      if (!row || !visibleTo(row, email)) throw new Error('message not found');
      return { message: toMessage(row, email) };
    });

    // The whole thread the message belongs to (walk up to the root, then all descendants), oldest first.
    reg.onRequest('getThread', 1, async (payload, ctx) => {
      const email = emailOf(payload);
      const row = await fetchRow(ctx, idOf(payload));
      if (!row || !visibleTo(row, email)) throw new Error('message not found');
      const rows = await ctx.db.query<MessageRow>(
        `WITH RECURSIVE up AS (
           SELECT * FROM messages__message WHERE id = $1
           UNION ALL
           SELECT m.* FROM messages__message m JOIN up ON m.id = up.parent_message_id
         ), root AS (
           SELECT id FROM up WHERE parent_message_id IS NULL LIMIT 1
         ), down AS (
           SELECT m.* FROM messages__message m JOIN root ON m.id = root.id
           UNION ALL
           SELECT m.* FROM messages__message m JOIN down ON m.parent_message_id = down.id
         )
         SELECT ${COLUMNS} FROM down ORDER BY id ASC`,
        [row.id],
      );
      // Only the caller's visible messages — a thread can include exchanges the caller wasn't part of.
      const visible = rows.filter((r) => visibleTo(r, email));
      return { messages: visible.map((r) => toMessage(r, email)) };
    });

    reg.onRequest('markRead', 1, async (payload, ctx) => {
      const email = emailOf(payload);
      const id = idOf(payload);
      await ctx.tx(async (t) => {
        const rows = await t.query<{ id: string }>(
          `UPDATE messages__message SET is_read = true WHERE id = $1 AND recipient_email = $2 RETURNING id`,
          [id, email],
        );
        if (!rows[0]) throw new Error('message not found');
        t.emit('messages.message.read', 1, { id, recipientEmail: email });
      });
      return { id, read: true };
    });

    reg.onRequest('setStarred', 1, async (payload, ctx) => {
      const email = emailOf(payload);
      const id = idOf(payload);
      const starred = Boolean((payload as { starred?: unknown }).starred);
      const rows = await ctx.db.query<{ id: string }>(
        `UPDATE messages__message
            SET recipient_starred = CASE WHEN recipient_email = $2 THEN $3 ELSE recipient_starred END,
                sender_starred    = CASE WHEN sender_email = $2 THEN $3 ELSE sender_starred END
          WHERE id = $1 AND (recipient_email = $2 OR sender_email = $2)
        RETURNING id`,
        [id, email, starred],
      );
      if (!rows[0]) throw new Error('message not found');
      return { id, starred };
    });

    reg.onRequest('setArchived', 1, async (payload, ctx) => {
      const email = emailOf(payload);
      const id = idOf(payload);
      const archived = Boolean((payload as { archived?: unknown }).archived);
      const rows = await ctx.db.query<{ id: string }>(
        `UPDATE messages__message
            SET recipient_archived = CASE WHEN recipient_email = $2 THEN $3 ELSE recipient_archived END,
                sender_archived    = CASE WHEN sender_email = $2 THEN $3 ELSE sender_archived END
          WHERE id = $1 AND (recipient_email = $2 OR sender_email = $2)
        RETURNING id`,
        [id, email, archived],
      );
      if (!rows[0]) throw new Error('message not found');
      return { id, archived };
    });

    // Soft-delete for the caller's side only; the other party keeps their copy.
    reg.onRequest('delete', 1, async (payload, ctx) => {
      const email = emailOf(payload);
      const id = idOf(payload);
      const rows = await ctx.db.query<{ id: string }>(
        `UPDATE messages__message
            SET recipient_deleted = CASE WHEN recipient_email = $2 THEN true ELSE recipient_deleted END,
                sender_deleted    = CASE WHEN sender_email = $2 THEN true ELSE sender_deleted END
          WHERE id = $1 AND (recipient_email = $2 OR sender_email = $2)
        RETURNING id`,
        [id, email],
      );
      if (!rows[0]) throw new Error('message not found');
      return { id, deleted: true };
    });

    reg.onRequest('unreadCount', 1, async (payload, ctx) => {
      const email = emailOf(payload);
      const rows = await ctx.db.query<{ c: number }>(
        `SELECT count(*)::int AS c FROM messages__message
          WHERE recipient_email = $1 AND NOT is_read AND NOT recipient_deleted`,
        [email],
      );
      return { count: rows[0]?.c ?? 0 };
    });
  },
};

export default messages;
