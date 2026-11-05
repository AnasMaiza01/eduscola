import {
  PluginModule,
  PluginRegistration,
  PluginExecutionContext,
  SearchResultItem,
  SearchResultType,
  SearchSchema,
} from '@eduscola/contracts';

/**
 * Global Search — fans one query out across the platform's entities over the
 * bus (each list is tenant-scoped, so isolation is automatic), filters by a
 * case-insensitive substring match on the relevant text fields, and returns a
 * flat, typed, navigable result list. Imports no other plugin and touches no DB.
 *
 * Adding a new searchable entity = one entry in SEARCHERS below.
 */

/**
 * A row as it arrives from another plugin's list op over the bus — genuinely
 * unknown-shaped JSON, so an index signature rather than `any`. This still
 * type-checks the accessors below (`r.name` is `unknown`, not silently valid),
 * which is the whole point of not using `any` here.
 */
type SearchRow = Record<string, unknown>;

/** Narrow an unknown bus field for display. `opt` treats '' as absent. */
const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));
const opt = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v) || 0);

interface Searcher {
  type: SearchResultType;
  plugin: string;
  op: string;
  key: string; // the array key in the plugin's list response
  fields: string[]; // fields to match the query against
  url: string; // navigation target (list route)
  name: (row: SearchRow) => string;
  description?: (row: SearchRow) => string | undefined;
}

const SEARCHERS: Searcher[] = [
  { type: 'student', plugin: 'students', op: 'list', key: 'students', fields: ['name', 'email'], url: '/students', name: (r) => str(r.name), description: (r) => opt(r.email) },
  { type: 'teacher', plugin: 'teachers', op: 'list', key: 'teachers', fields: ['name', 'email', 'subject'], url: '/teachers', name: (r) => str(r.name), description: (r) => opt(r.subject) ?? opt(r.email) },
  { type: 'course', plugin: 'courses', op: 'list', key: 'courses', fields: ['name', 'code'], url: '/courses', name: (r) => str(r.name), description: (r) => opt(r.code) },
  { type: 'class', plugin: 'classes', op: 'list', key: 'classes', fields: ['name', 'course_name', 'teacher_name'], url: '/classes', name: (r) => str(r.name), description: (r) => opt(r.course_name) },
  { type: 'grade', plugin: 'grades', op: 'list', key: 'grades', fields: ['student_name', 'class_name', 'type'], url: '/grades', name: (r) => `${opt(r.student_name) ?? 'Grade'} — ${str(r.value)}`, description: (r) => opt(r.class_name) },
  { type: 'attendance', plugin: 'attendance', op: 'listSessions', key: 'sessions', fields: ['className', 'courseName', 'date'], url: '/attendance', name: (r) => `${opt(r.className) ?? 'Session'} · ${str(r.date)}`, description: (r) => `${num(r.presentCount)}/${num(r.presentCount) + num(r.absentCount)} present` },
  { type: 'payment', plugin: 'payments', op: 'list', key: 'payments', fields: ['studentName', 'description'], url: '/payments', name: (r) => `${opt(r.studentName) ?? 'Payment'} — ${str(r.amount)} DT`, description: (r) => opt(r.status) },
];

const matches = (row: SearchRow, fields: string[], q: string): boolean =>
  fields.some((f) => {
    const v = row?.[f];
    return typeof v === 'string' && v.toLowerCase().includes(q);
  });

const search: PluginModule = {
  manifest: {
    id: 'search',
    name: 'Search',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'search' },
    publishes: [],
    subscribes: [],
    rpc: [{ operation: 'search', version: 1 }],
    entitlement: 'search',
    marketplace: {
      displayName: 'Global Search',
      description: 'Search across the records and modules available to your institution.',
      category: 'academic',
      subscriptionFeature: 'ai',
    },
    migrations: [], // owns no data — pure aggregation over the bus
  },

  register(reg: PluginRegistration): void {
    reg.onRequest('search', 1, async (payload, ctx: PluginExecutionContext) => {
      const parsed = SearchSchema.safeParse(payload);
      if (!parsed.success) throw new Error('query must be at least 2 characters');
      const { query, limit, types } = parsed.data;
      const q = query.trim().toLowerCase();
      const cap = limit ?? 10;
      const active = SEARCHERS.filter((s) => !types || types.includes(s.type));

      const results: SearchResultItem[] = [];
      for (const s of active) {
        let rows: SearchRow[] = [];
        try {
          const res = await ctx.request(s.plugin, s.op, 1, {});
          if (res.ok) rows = ((res.payload as Record<string, unknown>)[s.key] as SearchRow[]) ?? [];
        } catch {
          rows = []; // a plugin being unavailable must not break the whole search
        }
        for (const row of rows) {
          if (!matches(row, s.fields, q)) continue;
          results.push({ type: s.type, id: String(row.id), name: s.name(row), description: s.description?.(row), url: s.url });
        }
      }

      const total = results.length;
      return { results: results.slice(0, cap), total };
    });
  },
};

export default search;
