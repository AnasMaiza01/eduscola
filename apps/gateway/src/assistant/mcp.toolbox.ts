import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { AiToolDefinition } from '@eduscola/contracts';

/** An MCP server the assistant draws tools from. */
export interface McpServerEntry {
  /** Unique; prefixes the tool names of every server but the first. */
  name: string;
  url: string;
  headers: Record<string, string>;
}

export interface ToolboxTool extends AiToolDefinition {
  title: string;
  titleFr: string | null;
  risk: string;
}

export interface ToolboxResult {
  text: string;
  isError: boolean;
  meta: Record<string, unknown>;
}

const CALL_TIMEOUT_MS = 45_000;

/**
 * The assistant's MCP client side: connects to each configured server over
 * Streamable HTTP, discovers its tools, and routes a call to the server that
 * owns the tool. Today the list has one entry (EduScola's own server, reached
 * with the user's session); another server is one more entry.
 */
export class McpToolbox {
  private constructor(
    private readonly clients: Client[],
    private readonly owners: Map<string, { client: Client; remoteName: string }>,
    readonly tools: ToolboxTool[],
  ) {}

  static async open(servers: McpServerEntry[]): Promise<McpToolbox> {
    const clients: Client[] = [];
    const owners = new Map<string, { client: Client; remoteName: string }>();
    const tools: ToolboxTool[] = [];
    try {
      for (const [index, server] of servers.entries()) {
        const client = new Client({ name: 'eduscola-assistant', version: '1.0.0' });
        await client.connect(new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers: server.headers, redirect: 'error' } }));
        clients.push(client);
        const listed = await client.listTools();
        for (const tool of listed.tools) {
          const name = index === 0 ? tool.name : `${server.name}__${tool.name}`;
          if (owners.has(name)) continue;
          owners.set(name, { client, remoteName: tool.name });
          const meta = (tool._meta ?? {}) as Record<string, unknown>;
          tools.push({
            name,
            description: tool.description ?? '',
            inputSchema: tool.inputSchema as Record<string, unknown>,
            title: tool.title ?? tool.name,
            titleFr: typeof meta['eduscola/titleFr'] === 'string' ? (meta['eduscola/titleFr'] as string) : null,
            risk: typeof meta['eduscola/risk'] === 'string' ? (meta['eduscola/risk'] as string) : 'unknown',
          });
        }
      }
    } catch (err) {
      await Promise.all(clients.map((c) => c.close().catch(() => undefined)));
      throw err;
    }
    // Sorted: the tool list is part of the prompt prefix the provider caches.
    tools.sort((a, b) => a.name.localeCompare(b.name));
    return new McpToolbox(clients, owners, tools);
  }

  async call(name: string, args: Record<string, unknown>): Promise<ToolboxResult> {
    const owner = this.owners.get(name);
    if (!owner) return { text: JSON.stringify({ error: `Unknown tool "${name}".` }), isError: true, meta: {} };
    try {
      const res = await owner.client.callTool({ name: owner.remoteName, arguments: args }, undefined, { timeout: CALL_TIMEOUT_MS });
      const blocks = Array.isArray(res.content) ? (res.content as Array<{ type: string; text?: string }>) : [];
      const text = blocks.map((b) => (b.type === 'text' ? b.text ?? '' : '')).join('\n') || 'null';
      return { text, isError: res.isError === true, meta: (res._meta ?? {}) as Record<string, unknown> };
    } catch (err) {
      // Protocol-level refusals (invalid arguments, timeout) come back as errors the model can read.
      return { text: JSON.stringify({ error: err instanceof Error ? err.message.slice(0, 300) : 'The tool call failed.' }), isError: true, meta: {} };
    }
  }

  async close(): Promise<void> {
    await Promise.all(this.clients.map((c) => c.close().catch(() => undefined)));
  }
}
