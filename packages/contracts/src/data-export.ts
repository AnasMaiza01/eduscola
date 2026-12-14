/** Error message core answers when the caller is not, or no longer, an Admin of the school. */
export const DATA_EXPORT_ADMIN_ONLY = 'DATA_EXPORT_ADMIN_ONLY';

/**
 * Full export of one school's database (iteam-sante #55, owner decision 2026-12-14):
 * every table of the school's own schema, whatever plugin owns it, as a ZIP of CSV
 * files plus the stored documents. Built by core, streamed by the gateway.
 */
export interface DataExport {
  id: string;
  status: 'queued' | 'running' | 'ready' | 'failed';
  /** Tables written so far / in total (total is 0 until the export starts). */
  tablesDone: number;
  tablesTotal: number;
  rows: number;
  files: number;
  sizeBytes: number | null;
  filename: string;
  requestedAt: string;
  /** When a ready file is erased from the server. */
  expiresAt: string | null;
}
