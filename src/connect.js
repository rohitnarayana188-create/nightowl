// Connect this computer: signs in the Claude Code command-line tool and starts Remote Control, without typing commands.
//
// Nightowl doesn't save your Claude login. It runs Claude Code's own "claude auth login", shows the page it
// asks for, and Claude Code keeps the login itself. No login is ever copied from another computer.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const WIN = process.platform === 'win32';
const MIN_VERSION = [2, 1, 295]; // older versions can't block messages when Nightowl is closed
const CLAUDE_LINK = /https:\/\/(?:claude\.ai|claude\.com)\/[^\s"'<>\x1b]+/;

// The Claude desktop app for Mac brings its own copy of Claude Code. Use the newest one.
function fromClaudeApp(home) {
  const root = path.join(home, 'Library', 'Application Support', 'Claude', 'claude-code');
  const list = (d) => { try { return fs.readdirSync(d); } catch { return []; } };
  const num = (v) => v.split('.').map(Number);
  const versions = list(root).filter((v) => /^\d+\.\d+\.\d+$/.test(v)).sort((a, b) => { const x = num(a), y = num(b); return y[0] - x[0] || y[1] - x[1] || y[2] - x[2]; });
  for (const v of versions) for (const sub of ['', ...list(path.join(root, v))]) {
    const f = path.join(root, v, sub, 'claude.app', 'Contents', 'MacOS', 'claude');
    if (fs.existsSync(f)) return f;
  }
  return null;
}
function findClaude() {
  if (process.env.NIGHTOWL_CLAUDE) return fs.existsSync(process.env.NIGHTOWL_CLAUDE) ? process.env.NIGHTOWL_CLAUDE : null;
  const home = os.homedir();
  const names = WIN ? ['claude.exe', 'claude.cmd'] : ['claude'];
  const dirs = [path.join(home, '.local', 'bin'), ...(process.env.PATH || '').split(path.delimiter).filter((d) => path.isAbsolute(d)),
    ...(WIN ? [path.join(process.env.APPDATA || home, 'npm')] : ['/opt/homebrew/bin', '/usr/local/bin'])];
  for (const d of dirs) for (const n of names) {
    const f = path.join(d, n);
    try { if (fs.statSync(f).isFile()) return f; } catch {}
  }
  return WIN ? null : fromClaudeApp(home);
}
// args are always fixed words or keys made by Nightowl, never something typed or read from elsewhere.
function runClaude(file, args, opts = {}) {
  const base = { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], ...opts };
  if (WIN && /\.cmd$/i.test(file)) return spawn('cmd.exe', ['/d', '/s', '/c', `""${file}" ${args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}"`], { ...base, windowsVerbatimArguments: true });
  return spawn(file, args, base);
}
function capture(file, args, withCode = false) {
  return new Promise((resolve) => {
    let out = '';
    const p = runClaude(file, args);
    const timer = setTimeout(() => p.kill(), 15000);
    p.stdin.on('error', () => {}); p.stdin.end();
    p.stdout.on('data', (d) => { out += d; });
    p.on('error', () => { clearTimeout(timer); resolve(withCode ? -1 : ''); });
    p.on('close', (code) => { clearTimeout(timer); resolve(withCode ? code : out); });
  });
}
const shellQuote = (s) => `'${s.replace(/'/g, `'\\''`)}'`;

function createConnect({ dataDir, openTab, openPath, approvalsReady, onChange, onSignedIn }) {
  let login = null;     // { proc, url, waitingForCode }
  let message = null;   // { ok, text }

  async function state() {
    const file = findClaude();
    const s = { installed: !!file, windows: WIN, version: null, versionOk: false, signedIn: false, email: null,
      approvals: approvalsReady(), signingIn: !!login, hasLink: !!login?.url, message };
    if (!file) return s;
    const [v, a] = await Promise.all([capture(file, ['--version']), capture(file, ['auth', 'status'])]);
    const m = /(\d+)\.(\d+)\.(\d+)/.exec(v);
    if (m) {
      s.version = m[0];
      const n = m.slice(1).map(Number);
      const i = n.findIndex((x, k) => x !== MIN_VERSION[k]);
      s.versionOk = i === -1 || n[i] > MIN_VERSION[i];
    }
    try { const j = JSON.parse(a); s.signedIn = j.loggedIn === true; s.email = j.email || null; } catch {}
    s.signingIn = !!login; s.hasLink = !!login?.url; s.message = message;
    return s;
  }

  function signIn() {
    if (login) return;
    const file = findClaude();
    if (!file) return;
    message = null;
    const env = { ...process.env };
    const linkFile = path.join(dataDir, `signin-link-${process.pid}`);
    fs.rmSync(linkFile, { force: true });
    if (!WIN) {
      // Ask Claude Code to hand its sign-in page to Nightowl instead of another browser.
      const helper = path.join(dataDir, 'open-signin.sh');
      fs.writeFileSync(helper, '#!/bin/sh\numask 077\nprintf %s "$1" > "$NIGHTOWL_LINK_FILE.tmp" && mv "$NIGHTOWL_LINK_FILE.tmp" "$NIGHTOWL_LINK_FILE"\n', { mode: 0o700 });
      env.BROWSER = helper; env.NIGHTOWL_LINK_FILE = linkFile;
    }
    const proc = runClaude(file, ['auth', 'login'], { env });
    const me = { proc, url: null, opened: false };
    login = me;
    let out = '';
    const show = (url) => { if (!me.opened && login === me) { me.opened = true; openTab(url); } };
    const poll = setInterval(() => {
      let t; try { t = fs.readFileSync(linkFile, 'utf8'); } catch { return; }
      fs.rmSync(linkFile, { force: true });
      if (CLAUDE_LINK.exec(t)?.[0] === t) show(t);
    }, 200);
    const read = (d) => {
      out = (out + d).slice(-20000);
      const m = /(https:\/\/\S+)\s/.exec(out);
      if (!me.url && m && CLAUDE_LINK.exec(m[1])?.[0] === m[1]) {
        me.url = m[1];
        setTimeout(() => show(me.url), WIN ? 0 : 1500); // fallback: the page that gives you a code to paste
        onChange();
      }
      if (/doesn't look like the full code|invalid code/i.test(String(d))) { message = { ok: false, text: 'That code didn’t work. Copy the whole code and try again.' }; onChange(); }
    };
    proc.stdin.on('error', () => {});
    proc.stdout.on('data', read); proc.stderr.on('data', read);
    const limit = setTimeout(() => proc.kill(), 10 * 60 * 1000);
    const done = (ok) => {
      clearInterval(poll); clearTimeout(limit); fs.rmSync(linkFile, { force: true });
      if (login !== me) return;
      login = null;
      message = ok ? { ok: true, text: 'Signed in.' } : { ok: false, text: 'Sign-in didn’t finish. Try again.' };
      onChange();
      if (ok) onSignedIn();
    };
    proc.on('error', () => done(false));
    proc.on('close', (code) => done(code === 0));
    onChange();
  }
  function submitCode(code) {
    code = String(code || '').trim();
    if (!login || !code || code.length > 4000 || /[\r\n]/.test(code)) return false;
    message = null;
    login.proc.stdin.write(code + '\n');
    return true;
  }
  function cancel() {
    const l = login; login = null; message = null;
    l?.proc.kill();
    onChange();
  }

  // Remote Control asks its own yes/no questions the first time, so it runs in a real terminal window you can see.
  async function start(folder) {
    const s = await state();
    const file = findClaude();
    if (!file || !s.signedIn || !s.versionOk || !approvalsReady()) return { ok: false, error: 'Finish the steps above first.' };
    if (!path.isAbsolute(folder) || !fs.statSync(folder).isDirectory()) return { ok: false, error: 'That folder can’t be opened.' };
    if (path.resolve(folder) === path.resolve(os.homedir())) return { ok: false, error: 'Choose one project folder, not your whole home folder.' };
    if (WIN) {
      // Paths travel as environment variables, so odd characters in a folder name can't become commands.
      const p = spawn('powershell.exe', ['-NoProfile', '-Command',
        "Start-Process powershell.exe -ArgumentList '-NoExit','-NoProfile','-Command','Set-Location -LiteralPath $env:NIGHTOWL_FOLDER; & $env:NIGHTOWL_CLAUDE_FILE remote-control'"],
      { windowsHide: true, stdio: 'ignore', env: { ...process.env, NIGHTOWL_FOLDER: folder, NIGHTOWL_CLAUDE_FILE: file } });
      return new Promise((resolve) => {
        p.on('error', () => resolve({ ok: false, error: 'Windows couldn’t open a terminal window.' }));
        p.on('close', (c) => resolve(c === 0 ? { ok: true } : { ok: false, error: 'Windows couldn’t open a terminal window.' }));
      });
    }
    const script = path.join(dataDir, 'Connect to Claude.command');
    fs.writeFileSync(script, `#!/bin/sh\ncd ${shellQuote(folder)} || exit 1\nexec ${shellQuote(file)} remote-control\n`, { mode: 0o700 });
    const err = await openPath(script);
    return err ? { ok: false, error: err } : { ok: true };
  }
  // Tells Claude Code about Nightowl's browser control (user scope: works in every project on this computer).
  async function removeTools(name = 'nightowl') { const file = findClaude(); if (file) await capture(file, ['mcp', 'remove', '--scope', 'user', name], true); }
  async function addTools(url, token, name = 'nightowl') {
    const file = findClaude();
    if (!file) throw new Error('Claude Code isn’t installed yet. Do step 1 first.');
    await removeTools(name);
    const code = await capture(file, ['mcp', 'add', '--scope', 'user', '--transport', 'http', name, url, '--header', `Authorization: Bearer ${token}`], true);
    if (code !== 0) throw new Error('Claude Code didn’t accept browser control. A company setting may block it.');
  }
  return { addTools, removeTools, state, signIn, submitCode, cancel, start, link: () => login?.url || null };
}
module.exports = { createConnect };
