/**
 * WebMCP: register portfolio tools with the browser's model context
 * (navigator.modelContext / document.modelContext) so an in-browser agent can
 * call them without scraping. Each tool proxies to the public MCP server.
 */
type ToolDef = {
  name: string;
  description: string;
  inputSchema: object;
  annotations?: Record<string, boolean>;
  execute: (args: Record<string, unknown>) => Promise<unknown>;
};

const w = window as unknown as { __natanWebMcp?: boolean };
const mc =
  (document as unknown as { modelContext?: { registerTool?: (t: ToolDef) => void } }).modelContext ??
  (navigator as unknown as { modelContext?: { registerTool?: (t: ToolDef) => void } }).modelContext;

async function callMcp(name: string, args: Record<string, unknown> = {}) {
  const res = await fetch('/api/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: crypto.randomUUID(), method: 'tools/call', params: { name, arguments: args } }),
  });
  if (!res.ok) throw new Error(`MCP request failed: ${res.status}`);
  return res.json();
}

if (!w.__natanWebMcp && mc?.registerTool) {
  w.__natanWebMcp = true;
  const empty = { type: 'object', properties: {}, additionalProperties: false };
  mc.registerTool({
    name: 'get_natan_cavalcanti_resume',
    description: "Return Natan Cavalcanti's public resume as structured JSON (experience, skills, proof points, links).",
    inputSchema: empty,
    annotations: { readOnlyHint: true },
    execute: async () => (await fetch('/api/resume.json')).json(),
  });
  mc.registerTool({
    name: 'get_natan_cavalcanti_services',
    description: 'List the backend, modernization, and AI-enabled backend engagements Natan Cavalcanti offers.',
    inputSchema: empty,
    annotations: { readOnlyHint: true },
    execute: () => callMcp('get_services'),
  });
  mc.registerTool({
    name: 'check_natan_cavalcanti_availability',
    description: "Check Natan Cavalcanti's current availability for roles and contracts.",
    inputSchema: empty,
    annotations: { readOnlyHint: true },
    execute: () => callMcp('check_availability'),
  });
}
