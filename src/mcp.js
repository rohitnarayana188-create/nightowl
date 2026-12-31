// A small tool server (MCP) that only Claude Code on this computer can reach, protected by a random key.
const http = require('http');
const crypto = require('crypto');

const MCP_PATH = '/mcp';
const MAX_BODY = 1024 * 1024;

// tools: list for Claude. run(name, args) -> text or content list. token() -> current key.
function createToolServer({ name, instructions, tools, run, token }) {
  let server = null;
  const known = new Set(tools.map((t) => t.name));
  async function rpc(m) {
    const ok = (result) => ({ jsonrpc: '2.0', id: m.id, result });
    if (m.method === 'initialize') return ok({ protocolVersion: typeof m.params?.protocolVersion === 'string' ? m.params.protocolVersion : '2025-06-18', capabilities: { tools: {} }, serverInfo: { name, version: '1' }, instructions });
    if (m.method === 'ping') return ok({});
    if (m.method === 'tools/list') return ok({ tools });
    if (m.method === 'tools/call') {
      if (!known.has(m.params?.name)) return { jsonrpc: '2.0', id: m.id, error: { code: -32602, message: 'Unknown tool' } };
      try { const r = await run(m.params.name, m.params.arguments || {}); return ok({ content: Array.isArray(r) ? r : [{ type: 'text', text: r }] }); }
      catch (e) { return ok({ isError: true, content: [{ type: 'text', text: e.message }] }); }
    }
    return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Not supported' } };
  }
  function onHttp(req, res) {
    const end = (code, body) => { if (res.destroyed) return; res.writeHead(code, body ? { 'Content-Type': 'application/json' } : {}); res.end(body && JSON.stringify(body)); };
    const got = Buffer.from(req.headers.authorization || ''); const want = Buffer.from(`Bearer ${token()}`);
    // Web pages always send an Origin header; Claude Code doesn't. Refuse anything that comes from a web page.
    if (req.headers.origin || got.length !== want.length || !crypto.timingSafeEqual(got, want) || req.url !== MCP_PATH) return end(403);
    if (req.method !== 'POST') return end(405);
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) req.destroy(); else chunks.push(c); });
    req.on('end', async () => {
      let m; try { m = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return end(400); }
      if (!m || typeof m !== 'object' || Array.isArray(m)) return end(400);
      if (m.id === undefined) return end(202);
      end(200, await rpc(m));
    });
  }
  return {
    listen: (port) => new Promise((resolve, reject) => { const s = http.createServer(onHttp); s.once('error', reject);
      s.listen(port, '127.0.0.1', () => { s.removeListener('error', reject); s.on('error', () => {}); server = s; resolve(s.address().port); }); }),
    close() { server?.close(); server?.closeAllConnections?.(); server = null; },
    listening: () => !!server,
    url: (port) => `http://127.0.0.1:${port}${MCP_PATH}`,
  };
}
module.exports = { createToolServer };
