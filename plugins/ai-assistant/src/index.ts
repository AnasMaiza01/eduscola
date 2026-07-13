import { PluginModule, PluginRegistration, PluginExecutionContext, AskAssistantSchema, AiContext } from '@eduscola/contracts';
import { createLLMProvider } from './llm';

/**
 * AI Assistant — answers natural-language questions about the institution.
 *
 * READ-ONLY and DB-free: based on the requested context it fetches the relevant
 * data from other plugins OVER THE BUS (tenant-scoped, so isolation is
 * automatic), builds a prompt, and asks an LLM (Mistral by default, pluggable
 * via LLMProvider). It never writes data and imports no other plugin.
 */

const PROMPT_TEMPLATE = `You are an AI assistant for an educational ERP system called EduScola.
You have access to the following data about this institution:

{context_data}

User question: {question}

Provide a clear, concise, and helpful answer. If the data doesn't contain the answer, say "I couldn't find that information in the current data."`;

async function listFrom(ctx: PluginExecutionContext, plugin: string, op: string, key: string): Promise<any[]> {
  try {
    const res = await ctx.request(plugin, op, 1, {});
    if (res.ok) return ((res.payload as Record<string, unknown>)[key] as any[]) ?? [];
  } catch {
    /* ignore */
  }
  return [];
}

/** Build a compact, human-readable context block for the given scope (tenant-scoped). */
async function buildContext(ctx: PluginExecutionContext, context: AiContext): Promise<string> {
  const cap = 15;
  const lines: string[] = [];
  const add = (label: string, items: string[]) => lines.push(`${label} (${items.length}): ${items.slice(0, cap).join(', ') || 'none'}`);

  if (context === 'students' || context === 'general') {
    const students = await listFrom(ctx, 'students', 'list', 'students');
    add('Students', students.map((s) => s.name));
  }
  if (context === 'teachers' || context === 'general') {
    const teachers = await listFrom(ctx, 'teachers', 'list', 'teachers');
    add('Teachers', teachers.map((t) => `${t.name}${t.subject ? ` (${t.subject})` : ''}`));
  }
  if (context === 'classes' || context === 'general') {
    const classes = await listFrom(ctx, 'classes', 'list', 'classes');
    add('Classes', classes.map((c) => `${c.name}${c.teacher_name ? ` — ${c.teacher_name}` : ''}`));
  }
  if (context === 'grades') {
    const grades = await listFrom(ctx, 'grades', 'list', 'grades');
    add('Grades', grades.map((g) => `${g.student_name ?? '?'}: ${g.value} in ${g.class_name ?? '?'}`));
  }
  if (context === 'attendance') {
    const sessions = await listFrom(ctx, 'attendance', 'listSessions', 'sessions');
    add('Attendance sessions', sessions.map((s) => `${s.className ?? '?'} ${s.date}: ${s.presentCount} present / ${s.absentCount} absent`));
  }
  if (context === 'payments' || context === 'general') {
    const payments = await listFrom(ctx, 'payments', 'list', 'payments');
    const unpaid = payments.filter((p) => p.status !== 'paid').length;
    add('Payments', payments.map((p) => `${p.studentName ?? '?'}: ${p.amount} DT (${p.status})`));
    lines.push(`Payments summary: ${payments.length} total, ${unpaid} unpaid.`);
  }
  return lines.join('\n') || 'No data available.';
}

const aiAssistant: PluginModule = {
  manifest: {
    id: 'ai-assistant',
    name: 'AI Assistant',
    version: '0.1.0',
    dependencies: [],
    data: { namespace: 'ai_assistant' },
    publishes: [],
    subscribes: [],
    rpc: [{ operation: 'ask', version: 1 }],
    entitlement: 'ai-assistant',
    migrations: [], // owns no data — read-only aggregation over the bus + LLM
  },

  register(reg: PluginRegistration): void {
    reg.onRequest('ask', 1, async (payload, ctx) => {
      const parsed = AskAssistantSchema.safeParse(payload);
      if (!parsed.success) throw new Error('question is required');
      const { question, context = 'general' } = parsed.data;

      const contextData = await buildContext(ctx, context);
      const prompt = PROMPT_TEMPLATE.replace('{context_data}', contextData).replace('{question}', question);

      const provider = createLLMProvider();
      const answer = await provider.ask(prompt, context); // may throw → gateway maps to 500
      ctx.logger.info('ai assistant answered', { context, questionLength: question.length });
      return { assistant: { answer, sources: [context] } };
    });
  },
};

export default aiAssistant;
