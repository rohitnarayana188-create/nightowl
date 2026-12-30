// Approvals: every message sent to Claude Code on this computer waits here until you approve it.
//
// How it works: Claude Code has "hooks". We add one to ~/.claude/settings.json that sends each new message to
// Nightowl (this computer only, never the network) and waits. If you reject it, if nobody answers, or if
// Nightowl is closed, Claude Code blocks the message (onFailure: "block", Claude Code 2.1.295 or newer).
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const HOOK_PATH = '/nightowl-approval';
const HOOK_SECONDS = 600;
const ANSWER_SECONDS = 570;            // answer "blocked" ourselves just before Claude Code gives up
const MAX_BODY = 5 * 1024 * 1024;

// load/save: small object { enabled, port, token }. onChange: refresh the page. onRequest: a new message arrived.
function createApprovals({ load, save, onChange, onRequest }) {
  const settingsFile = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json');
  const pending = new Map();
  let server = null;
  let error = null;
  let seq = 1;

  // ---------- Claude Code settings ----------
  function readSettings() {
    let text;
    try { text = fs.readFileSync(settingsFile(), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return {}; throw e; }
    if (!text.trim()) return {};
    let s;
    try { s = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { s = null; }
    if (!s || typeof s !== 'object' || Array.isArray(s)) throw new Error(`Claude Code's settings file has a mistake in it, so Nightowl left it alone: ${settingsFile()}`);
    return s;
  }
  function writeSettings(s) {
    const file = settingsFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (fs.existsSync(file)) fs.copyFileSync(file, file + '.nightowl-backup');
    const tmp = `${file}.nightowl-tmp`;
    fs.writeFileSync(tmp, JSON.stringify(s, null, 2) + '\n', { mode: 0o600 });
    fs.renameSync(tmp, file);
  }
  const isOurs = (h) => h?.type === 'http' && String(h.url || '').endsWith(HOOK_PATH);
  function withoutHook(s) {
    const groups = s.hooks?.UserPromptSubmit;
    if (!Array.isArray(groups)) return s;
    const kept = groups.map((g) => (Array.isArray(g?.hooks) ? { ...g, hooks: g.hooks.filter((h) => !isOurs(h)) } : g))
      .filter((g) => !Array.isArray(g?.hooks) || g.hooks.length);
    const hooks = { ...s.hooks, UserPromptSubmit: kept };
    if (!kept.length) delete hooks.UserPromptSubmit;
    const out = { ...s, hooks };
    if (!Object.keys(hooks).length) delete out.hooks;
    return out;
  }
  function installHook({ port, token }) {
    const s = withoutHook(readSettings());
    const hook = { type: 'http', url: `http://127.0.0.1:${port}${HOOK_PATH}`, timeout: HOOK_SECONDS, onFailure: 'block',
      headers: { Authorization: `Bearer ${token}` } };
    s.hooks = { ...s.hooks, UserPromptSubmit: [...(s.hooks?.UserPromptSubmit || []), { hooks: [hook] }] };
    writeSettings(s);
  }
  function hookInstalled({ port, token }) {
    try {
      const s = readSettings();
      if (s.disableAllHooks) return false;
      return (s.hooks?.UserPromptSubmit || []).some((g) => (g.hooks || []).some((h) =>
        isOurs(h) && h.url === `http://127.0.0.1:${port}${HOOK_PATH}` && h.onFailure === 'block' && h.headers?.Authorization === `Bearer ${token}`));
    } catch { return false; }
  }

  // ---------- Waiting messages ----------
  function reply(res, body) {
    if (res.writableEnded || res.destroyed) return;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  }
  function answer(id, approved, reason = 'Rejected on this computer in Nightowl.') {
    const p = pending.get(id);
    if (!p) return false;
    pending.delete(id);
    clearTimeout(p.timer);
    reply(p.res, approved ? {} : { decision: 'block', reason });
    onChange();
    return true;
  }
  function authorized(req, token) {
    const got = Buffer.from(req.headers.authorization || '');
    const want = Buffer.from(`Bearer ${token}`);
    return got.length === want.length && crypto.timingSafeEqual(got, want);
  }
  function onHttp(req, res) {
    const { token } = load();
    if (req.method !== 'POST' || req.url !== HOOK_PATH || !authorized(req, token)) { res.writeHead(403); return res.end(); }
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY) req.destroy(); else chunks.push(c); });
    req.on('end', () => {
      let input;
      try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { res.writeHead(400); return res.end(); }
      if (typeof input?.prompt !== 'string') { res.writeHead(400); return res.end(); }
      const id = seq++;
      const timer = setTimeout(() => answer(id, false, 'Nobody approved this message in Nightowl in time. Send it again.'), ANSWER_SECONDS * 1000);
      pending.set(id, { id, res, timer, time: Date.now(), prompt: input.prompt, cwd: String(input.cwd || ''),
        attachments: Array.isArray(input.attachments) ? input.attachments.length : 0 });
      // Claude Code gave up or was interrupted: the message is no longer waiting.
      res.on('close', () => { if (pending.delete(id)) { clearTimeout(timer); onChange(); } });
      onChange();
      onRequest(pending.get(id));
    });
  }

  // ---------- On / off ----------
  function listen(port) {
    return new Promise((resolve, reject) => {
      const s = http.createServer(onHttp);
      s.requestTimeout = 30000;
      s.once('error', reject);
      s.listen(port, '127.0.0.1', () => { s.removeListener('error', reject); s.on('error', () => {}); server = s; resolve(s.address().port); });
    });
  }
  function close() {
    for (const id of [...pending.keys()]) answer(id, false, 'Approvals were turned off before this message was approved.');
    server?.close(); server?.closeAllConnections?.();
    server = null;
  }
  async function start() {
    if (!load().enabled || server) return;
    try { await listen(load().port); error = null; }
    catch (e) { error = `Nightowl couldn't start listening (${e.code || e.message}). Messages to Claude Code stay blocked. Turn approvals off and on again.`; }
    onChange();
  }
  async function setEnabled(on) {
    try {
      if (on) {
        close();
        const token = crypto.randomBytes(32).toString('hex');
        const port = await listen(0);
        try { installHook({ port, token }); } catch (e) { close(); throw e; }
        save({ enabled: true, port, token });
      } else {
        const s = readSettings();
        const next = withoutHook(s);
        if (JSON.stringify(next) !== JSON.stringify(s)) writeSettings(next);
        save({ enabled: false });
        close();
      }
      error = null;
    } catch (e) { error = e.message; }
    onChange();
    return state();
  }
  function state() {
    const c = load();
    return { enabled: !!c.enabled, listening: !!server, hooked: !!c.enabled && hookInstalled(c), error,
      pending: [...pending.values()].map(({ id, time, prompt, cwd, attachments }) => ({ id, time, prompt, cwd, attachments })) };
  }
  return { start, setEnabled, answer, state };
}
module.exports = { createApprovals };
