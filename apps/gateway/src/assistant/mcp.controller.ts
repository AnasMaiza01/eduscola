import { Controller, Delete, Get, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { RequestContextService } from '@eduscola/bus';
import { AuthGuard } from '../auth/auth.guard';
import { FeatureGuard } from '../auth/feature.guard';
import { Feature } from '../auth/feature.decorator';
import { callerOf } from './caller';
import { AssistantMcpServerFactory } from './mcp.server';

/** Header by which the assistant ties prepared actions to a conversation of the caller. */
export const CONVERSATION_HEADER = 'x-assistant-conversation';

const METHOD_NOT_ALLOWED = { jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null };

/**
 * MCP over Streamable HTTP — POST /mcp.
 *
 * Authenticated like every other route (session token → AuthGuard) and gated by
 * the school's plan (@Feature('ai')). Stateless: each request gets its own
 * server and transport, bound to the caller the guards just verified, so there
 * is no session to hijack and nothing shared between two users. GET (the SSE
 * stream) and DELETE (session end) have no meaning without sessions: 405.
 */
@Controller('mcp')
@UseGuards(AuthGuard, FeatureGuard)
@Feature('ai')
export class McpController {
  constructor(
    private readonly factory: AssistantMcpServerFactory,
    private readonly context: RequestContextService,
  ) {}

  @Post()
  @HttpCode(200)
  async handle(@Req() req: any, @Res() res: any): Promise<void> {
    const caller = callerOf(req, this.context.get().correlationId);
    const raw = req.headers[CONVERSATION_HEADER];
    const conversationId = typeof raw === 'string' && /^\d{1,18}$/.test(raw) ? raw : null;
    const server = await this.factory.build(caller, conversationId);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch {
      if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal server error' }, id: null });
    }
  }

  @Get()
  @HttpCode(405)
  stream() {
    return METHOD_NOT_ALLOWED;
  }

  @Delete()
  @HttpCode(405)
  end() {
    return METHOD_NOT_ALLOWED;
  }
}
