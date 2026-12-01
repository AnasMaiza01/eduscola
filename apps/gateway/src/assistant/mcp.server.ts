import { Injectable } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { LoggerService } from '@eduscola/bus';
import { ApiClient, ApiError } from './api-client';
import { AssistantCaller } from './caller';
import { AssistantAccess } from './access.service';
import { ActionError, AssistantActions } from './actions.service';
import { ASSISTANT_TOOLS, AssistantTool, riskFor } from './tools';

/** `_meta` key under which a write tool reports the action it prepared. */
export const ACTION_META_KEY = 'eduscola/actionId';
/** `_meta` key on a navigation result: the page the interface should open. */
export const NAVIGATE_META_KEY = 'eduscola/navigate';
/** `_meta` key on a screen tool's result: the step for the user's interface (validated here, run there). */
export const SCREEN_META_KEY = 'eduscola/screen';
/** `_meta` key on a tool definition: its fixed risk class. */
export const RISK_META_KEY = 'eduscola/risk';

const MAX_RESULT_CHARS = 16_000;
const CALLS_PER_MINUTE = 40;

type ToolResult = { content: Array<{ type: 'text'; text: string }>; isError?: boolean; _meta?: Record<string, unknown> };

const ok = (data: unknown, meta?: Record<string, unknown>): ToolResult => {
  const text = JSON.stringify(data ?? null);
  return {
    content: [{ type: 'text', text: text.length > MAX_RESULT_CHARS ? JSON.stringify({ error: 'The result is too large. Narrow the request (filters or a lower limit).' }) : text }],
    ...(text.length > MAX_RESULT_CHARS ? { isError: true } : {}),
    ...(meta ? { _meta: meta } : {}),
  };
};
const failed = (message: string): ToolResult => ({ content: [{ type: 'text', text: JSON.stringify({ error: message }) }], isError: true });

/**
 * EduScola's MCP server: the tool catalogue, bound to ONE verified caller.
 *
 * A server instance is built per request from the session that reached the
 * endpoint, so identity, school, role and academic year are fixed before the
 * first tool is listed and no tool takes any of them as an argument.
 *
 * Read tools run. Write tools do NOT: over MCP they only prepare an action and
 * answer "awaiting approval" — there is no tool that approves or executes one.
 */
@Injectable()
export class AssistantMcpServerFactory {
  private readonly log;
  private readonly calls = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly access: AssistantAccess,
    private readonly actions: AssistantActions,
    logger: LoggerService,
  ) {
    this.log = logger.forComponent('assistant-mcp');
  }

  async build(caller: AssistantCaller, conversationId: string | null): Promise<McpServer> {
    const server = new McpServer({ name: 'eduscola', version: '1.0.0' }, { capabilities: { tools: {} } });
    // Typed loosely on purpose: the SDK's generic over a zod shape is too deep
    // for the compiler once the shape is not a literal. Validation is unaffected.
    const register = server.registerTool.bind(server) as unknown as (
      name: string,
      config: Record<string, unknown>,
      cb: (args: Record<string, unknown>) => Promise<ToolResult>,
    ) => unknown;
    for (const tool of await this.access.toolsFor(caller.user, ASSISTANT_TOOLS)) {
      register(
        tool.name,
        {
          title: tool.title.en,
          description: tool.description,
          inputSchema: tool.input,
          annotations: { readOnlyHint: tool.kind === 'read', destructiveHint: tool.kind === 'write' && tool.risk === 'critical', openWorldHint: false },
          _meta: { [RISK_META_KEY]: tool.kind === 'read' ? 'low' : tool.risk, 'eduscola/titleFr': tool.title.fr },
        },
        // The SDK has already validated `args` against the tool's schema.
        (args: Record<string, unknown>) => this.call(caller, tool, args ?? {}, conversationId),
      );
    }
    return server;
  }

  private async call(caller: AssistantCaller, tool: AssistantTool, args: Record<string, unknown>, conversationId: string | null): Promise<ToolResult> {
    const started = Date.now();
    const done = (outcome: string) =>
      this.log.info('tool call', { tool: tool.name, kind: tool.kind, outcome, userId: caller.user.userId, tenantId: caller.user.tenantId, ms: Date.now() - started });
    if (this.overLimit(`${caller.user.tenantId}:${caller.user.userId}`)) {
      done('rate_limited');
      return failed('Too many tool calls in a minute. Stop looking things up for this request: tell the user what you found so far and that they can ask again in a minute.');
    }
    try {
      if (tool.kind === 'read' && tool.destination) {
        // A page is only a destination the user could open anyway: same permission, checked here.
        const destination = tool.destination(args);
        if (!(await this.access.allowed(caller.user, { kind: 'read', feature: destination.feature, roles: destination.roles }))) {
          done('refused');
          return failed('The user cannot open that page with their role or plan.');
        }
        done('ok');
        return ok({ opened: destination.label.en, note: 'The interface is opening this page now. Tell the user which page you opened.' }, {
          [NAVIGATE_META_KEY]: { path: destination.path, label: destination.label },
        });
      }
      if (tool.kind === 'read' && tool.screen) {
        // Nothing to run here: the step acts on the user's own screen, as the user.
        done('handed_to_interface');
        return ok({ status: 'handed_to_interface' }, { [SCREEN_META_KEY]: tool.screen(args) });
      }
      if (tool.kind === 'read') {
        const data = await tool.run(new ApiClient(caller), args);
        done('ok');
        return ok(data);
      }
      const action = await this.actions.prepare(caller, tool, args, conversationId);
      done('prepared');
      return ok(
        {
          status: 'awaiting_user_approval',
          actionId: action.id,
          risk: riskFor(tool, args),
          summary: `${tool.title.en}: ${action.summary}`,
          changes: action.changes.map((c) => ({ field: c.label, before: c.before, after: c.after })),
          note: 'NOTHING has been changed. The action is now shown to the user, who must approve or reject it in the assistant panel. Tell them it is ready for their approval; never say it was done.',
        },
        { [ACTION_META_KEY]: action.id },
      );
    } catch (err) {
      done(err instanceof ApiError ? `http_${err.status}` : 'error');
      // Route and preparation messages are written for users and carry no data.
      if (err instanceof ApiError) return failed(err.status === 403 ? `Not allowed: ${err.message}` : err.message);
      if (err instanceof ActionError) return failed(err.message);
      return failed(err instanceof Error ? err.message.slice(0, 300) : 'The tool failed.');
    }
  }

  private overLimit(key: string): boolean {
    const now = Date.now();
    const bucket = this.calls.get(key);
    if (!bucket || bucket.resetAt <= now) {
      if (this.calls.size > 5000) for (const [k, b] of this.calls) if (b.resetAt <= now) this.calls.delete(k);
      this.calls.set(key, { count: 1, resetAt: now + 60_000 });
      return false;
    }
    bucket.count += 1;
    return bucket.count > CALLS_PER_MINUTE;
  }
}
