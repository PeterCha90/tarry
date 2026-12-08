// Minimal stdio MCP server for tests: one tool, `echo`. Run with process.execPath.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const server = new Server({ name: 'mcp-tools-test', version: '1.0.0' }, { capabilities: { tools: {} } });

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'echo',
      description: 'Echoes the text back',
      inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    },
    { name: 'boom', description: 'Always fails', inputSchema: { type: 'object', properties: {} } },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  if (req.params.name === 'echo') {
    return { content: [{ type: 'text', text: `echo: ${String(req.params.arguments?.text ?? '')}` }] };
  }
  if (req.params.name === 'boom') {
    return { isError: true, content: [{ type: 'text', text: 'it broke' }] };
  }
  return { isError: true, content: [{ type: 'text', text: `unknown tool ${req.params.name}` }] };
});

await server.connect(new StdioServerTransport());
