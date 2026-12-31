// Nightowl Library: bookmarks manager, history and downloads.
const api = window.nightowl;
const $ = (id) => document.getElementById(id);
let view = 'bookmarks';
let searchTimer;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
const icon = (b) => b.favicon ? `<img class="fav" src="${esc(b.favicon)}" alt="">` : `<span class="dot">${esc(host(b.url)[0] || '•')}</span>`;
const size = (n) => !n ? '' : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`;

function setView(v) {
  view = ['bookmarks', 'history', 'downloads', 'extensions', 'approvals', 'connect', 'computers'].includes(v) ? v : 'bookmarks';
  document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('active', a.dataset.view === view));
  const titles = { bookmarks: 'Bookmarks', history: 'History', downloads: 'Downloads', extensions: 'Extensions', approvals: 'Approvals', connect: 'Connect this computer', computers: 'Two computers' };
  $('heading').textContent = titles[view];
  document.title = `${titles[view]} — Nightowl`;
  const action = { history: 'Clear all history', downloads: 'Clear list' }[view];
  $('action').hidden = !action;
  $('action').textContent = action || '';
  $('search').hidden = ['downloads', 'extensions', 'approvals', 'connect', 'computers'].includes(view);
  $('exttools').hidden = view !== 'extensions';
  $('apptools').hidden = view !== 'approvals';
  $('ctltools').hidden = view !== 'approvals';
  $('conntools').hidden = view !== 'connect';
  $('linktools').hidden = view !== 'computers';
  render();
}

async function render() {
  const q = $('search').value.trim().toLowerCase();
  if (view === 'bookmarks') return renderBookmarks(q);
  if (view === 'history') return renderHistory(q);
  if (view === 'extensions') return renderExtensions();
  if (view === 'approvals') return renderApprovals();
  if (view === 'connect') return renderConnect();
  if (view === 'computers') return renderComputers();
  return renderDownloads();
}

// ---------- Approvals ----------
async function renderApprovals() {
  const [s, c] = await Promise.all([api.approvals.state(), api.control.state()]);
  if (view !== 'approvals') return;
  const ok = s.enabled && s.listening && s.hooked;
  $('app-status').className = s.error || (s.enabled && !ok) ? 'bad' : ok ? 'ok' : '';
  $('app-status').textContent = s.error || (ok ? 'On. Messages to Claude Code wait here for your approval.'
    : s.enabled ? "Needs fixing: Claude Code isn't connected to this page, so messages may run without asking. Turn it off and on again."
    : 'Off. Claude Code runs messages without asking here.');
  $('app-toggle').textContent = s.enabled ? 'Turn off' : 'Turn on approvals';
  $('app-toggle').className = s.enabled ? '' : 'primary';
  $('app-toggle').onclick = async () => { $('app-toggle').disabled = true; await api.approvals.enable(!s.enabled); $('app-toggle').disabled = false; renderApprovals(); };
  const live = c.enabled && c.listening && !c.error;
  $('ctl-status').className = c.error || c.stopped ? 'bad' : live ? 'ok' : '';
  $('ctl-status').textContent = c.error || (c.stopped ? 'Stopped. Claude can’t use the browser.' : live ? (c.page ? `On. Claude’s tab: ${c.page.slice(0, 120)}` : 'On. Claude has no page open.') : 'Off.');
  $('ctl-toggle').textContent = c.stopped ? 'Let Claude continue' : c.enabled ? 'Turn off' : 'Turn on browser control';
  $('ctl-toggle').className = c.enabled && !c.stopped ? '' : 'primary';
  $('ctl-toggle').disabled = !c.enabled && !ok;
  $('ctl-toggle').onclick = async () => { $('ctl-toggle').disabled = true; if (c.stopped) await api.control.resume(); else await api.control.enable(!c.enabled); renderApprovals(); };
  $('ctl-stop').hidden = !c.enabled || c.stopped;
  $('ctl-stop').onclick = () => api.control.stop();
  // Keep cards that are already showing, so buttons never move under your mouse.
  const ids = new Set([...s.pending.map((p) => String(p.id)), ...c.asks.map((a) => `site-${a.id}`)]);
  if (!$('list').querySelector('.approve-card')) $('list').innerHTML = '';
  document.querySelectorAll('.approve-card').forEach((c) => { if (!ids.has(c.dataset.id)) c.remove(); });
  for (const p of s.pending) {
    if ($('list').querySelector(`.approve-card[data-id="${p.id}"]`)) continue;
    const card = document.createElement('div');
    card.className = 'approve-card';
    card.dataset.id = p.id;
    card.innerHTML = `<div class="meta">${esc(new Date(p.time).toLocaleTimeString())} · Folder: ${esc(p.cwd)}${p.attachments ? ` · ${Number(p.attachments)} attachment(s)` : ''}</div>
      <pre></pre><div class="buttons"><button class="primary" data-ok="1">Approve and run</button><button class="danger" data-ok="0">Reject</button></div>`;
    card.querySelector('pre').textContent = p.prompt;
    card.querySelectorAll('button').forEach((b) => { b.onclick = () => api.approvals.answer({ id: p.id, approved: b.dataset.ok === '1' }); });
    $('list').append(card);
  }
  for (const a of c.asks) {
    if ($('list').querySelector(`.approve-card[data-id="site-${a.id}"]`)) continue;
    const card = document.createElement('div');
    card.className = 'approve-card'; card.dataset.id = `site-${a.id}`;
    card.innerHTML = `<div class="meta">${esc(new Date(a.time).toLocaleTimeString())} · Browser control</div><pre></pre>
      <div class="buttons"><button class="primary" data-ok="1">Allow this site</button><button class="danger" data-ok="0">Don't allow</button></div>`;
    card.querySelector('pre').textContent = `Let Claude see, click and type on ${a.origin}?\nThis lasts until you press Stop or quit Nightowl.`;
    card.querySelectorAll('button').forEach((b) => { b.onclick = () => api.control.answer({ id: a.id, allowed: b.dataset.ok === '1' }); });
    $('list').append(card);
  }
  empty(!s.pending.length && !c.asks.length && s.enabled ? 'No messages waiting.' : '');
}
api.on('approvals-changed', () => { if (view === 'approvals') renderApprovals(); });

// ---------- Connect this computer ----------
async function renderConnect() {
  $('list').innerHTML = ''; empty('');
  const s = await api.connect.state();
  if (view !== 'connect') return;
  const step = (id, ok, text) => { $(id).classList.toggle('done', ok); if (text) $(id).querySelector('.what').textContent = text; };
  const cli = s.installed && s.versionOk;
  step('c-install', cli, cli ? `Installed (version ${s.version}).` : s.installed
    ? `Version ${s.version || 'unknown'} is too old. Run "claude update" in a terminal, then check again.`
    : `Not found. Paste this into ${s.windows ? 'PowerShell' : 'Terminal'}, then check again:`);
  $('c-cmd').hidden = s.installed;
  $('c-cmd').textContent = s.windows ? 'irm https://claude.ai/install.ps1 | iex' : 'curl -fsSL https://claude.ai/install.sh | bash';
  $('c-recheck').hidden = cli;
  step('c-approve', s.approvals, s.approvals ? 'On. Messages wait for you on the Approvals page.' : 'Needed first, so nothing runs without your OK.');
  $('c-approve-on').hidden = s.approvals;
  step('c-sign', s.signedIn, s.signedIn ? `Signed in${s.email ? ` as ${s.email}` : ''}.` : 'Usually needed only once. Claude Code keeps the login on this computer. Nightowl doesn\'t save it.');
  $('c-signin').hidden = s.signedIn || s.signingIn; $('c-signin').disabled = !cli;
  $('c-pending').hidden = !s.signingIn; $('c-copy').disabled = !s.hasLink;
  $('c-msg').textContent = s.message?.text || ''; $('c-msg').className = s.message ? (s.message.ok ? 'ok' : 'bad') : '';
  $('c-go').disabled = !(cli && s.approvals && s.signedIn);
}
$('c-recheck').onclick = renderConnect;
$('c-approve-on').onclick = async () => { const r = await api.approvals.enable(true); await renderConnect(); if (r.error) $('c-approve').querySelector('.what').textContent = r.error; };
$('c-signin').onclick = async () => { $('c-signin').disabled = true; await api.connect.signIn(); renderConnect(); };
$('c-cancel').onclick = () => api.connect.cancel();
$('c-copy').onclick = async () => { if (await api.connect.copyLink()) $('c-copy').textContent = 'Copied'; setTimeout(() => { $('c-copy').textContent = 'Copy link'; }, 2000); };
$('c-form').onsubmit = async (e) => { e.preventDefault(); if (await api.connect.code($('c-code').value)) $('c-code').value = ''; };
$('c-go').onclick = async () => {
  const r = await api.connect.start();
  $('c-gomsg').className = r.ok ? 'ok' : 'bad';
  $('c-gomsg').textContent = r.ok ? 'Look at the terminal window. When it says it is ready, open claude.ai/code on your other computer.' : r.error || '';
};
api.on('connect-changed', () => { if (view === 'connect') renderConnect(); });

// ---------- Two computers ----------
let filled = false;
async function renderComputers() {
  const { brain: b, helper: h } = await api.link.state();
  if (view !== 'computers') return;
  $('l-bstatus').className = b.error ? 'bad' : b.connected ? 'ok' : '';
  $('l-bstatus').textContent = b.error || (b.connected ? `Connected to ${b.connected}. Ask Claude Code on this computer to do something there.` : b.listening ? 'Waiting for your other computer.' : 'Off.');
  $('l-pair').hidden = !b.listening || !!b.connected;
  $('l-addr').textContent = b.addresses.map((a) => (b.port === 47615 ? a : `${a}:${b.port}`)).join('  or  ') || 'Not on a network';
  $('l-code').textContent = b.code || '';
  $('l-btoggle').textContent = b.enabled ? 'Turn off' : 'Use this computer with Claude'; $('l-btoggle').className = b.enabled ? '' : 'primary';
  $('l-new').hidden = !b.listening; $('l-bstop').hidden = !b.connected;
  $('l-live').hidden = !b.log.length;
  $('l-pic').hidden = !b.picture; if (b.picture) $('l-pic').src = `data:image/jpeg;base64,${b.picture}`;
  $('l-log').innerHTML = [...b.log].reverse().map((x) => `<li><span>${esc(new Date(x.time).toLocaleTimeString())}</span> ${esc(x.text)}</li>`).join('');
  $('l-brain').hidden = h.status !== 'off'; $('l-helper').hidden = b.enabled;
  $('l-hstatus').className = h.error ? 'bad' : h.status === 'connected' ? 'ok' : '';
  $('l-hstatus').textContent = h.error || (h.task ? `Claude is working until ${new Date(h.task.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}: ${h.task.text.slice(0, 300)}` : { off: 'Not connected.', connecting: 'Connecting…', connected: 'Connected. Waiting for a task.' }[h.status]);
  $('l-form').hidden = h.status !== 'off'; $('l-off').hidden = h.status === 'off'; $('l-hstop').hidden = !h.task;
  if (!filled) { filled = true; $('l-inaddr').value = h.address; $('l-incode').value = h.code; }
  // Keep cards that are already showing, so buttons never move under your mouse.
  const cards = [...(h.ask ? [{ key: `task-${h.ask.id}`, meta: 'Task for Claude', text: h.ask.text, yes: 'Approve', no: 'Reject', send: (ok) => api.link.answer({ id: h.ask.id, ok }) }] : []),
    ...h.sites.map((a) => ({ key: `site-${a.id}`, meta: 'Website', text: `Let Claude see, click and type on ${a.origin}?\nThis lasts until the task ends.`, yes: 'Allow this site', no: "Don't allow", send: (ok) => api.link.site({ id: a.id, ok }) }))];
  if (!$('list').querySelector('.approve-card')) $('list').innerHTML = '';
  document.querySelectorAll('.approve-card').forEach((c) => { if (!cards.some((x) => x.key === c.dataset.id)) c.remove(); });
  for (const x of cards) {
    if ($('list').querySelector(`.approve-card[data-id="${x.key}"]`)) continue;
    const card = document.createElement('div'); card.className = 'approve-card'; card.dataset.id = x.key;
    card.innerHTML = `<div class="meta">${esc(x.meta)}</div><pre></pre><div class="buttons"><button class="primary" data-ok="1">${esc(x.yes)}</button><button class="danger" data-ok="0">${esc(x.no)}</button></div>`;
    card.querySelector('pre').textContent = x.text;
    card.querySelectorAll('button').forEach((n) => { n.onclick = () => x.send(n.dataset.ok === '1'); });
    $('list').prepend(card);
    card.scrollIntoView({ block: 'center' });
  }
  empty('');
}
$('l-btoggle').onclick = async () => { $('l-btoggle').disabled = true; const { brain } = await api.link.state(); await api.link.brain(!brain.enabled); $('l-btoggle').disabled = false; renderComputers(); };
$('l-new').onclick = () => { if (confirm('Make a new code? The other computer must connect again with it.')) api.link.changeCode(); };
$('l-bstop').onclick = $('l-hstop').onclick = () => api.link.stop();
$('l-off').onclick = () => api.link.disconnect();
$('l-form').onsubmit = (e) => { e.preventDefault(); api.link.connect({ address: $('l-inaddr').value, code: $('l-incode').value }); };
api.on('link-changed', () => { if (view === 'computers') renderComputers(); });

function empty(msg) { $('empty').hidden = !msg; $('empty').textContent = msg || ''; }

async function renderBookmarks(q) {
  const all = await api.bookmarks.list();
  const list = all.filter((b) => !q || b.url.toLowerCase().includes(q) || (b.title || '').toLowerCase().includes(q));
  $('list').innerHTML = list.map((b) => `
    <div class="row" data-id="${b.id}">
      ${icon(b)}
      <div class="main"><a href="${esc(b.url)}">${esc(b.title || b.url)}</a><div class="url">${esc(b.url)}</div></div>
      <div class="actions">
        <button data-act="up" title="Move up">↑</button><button data-act="down" title="Move down">↓</button>
        <button data-act="edit">Edit</button><button data-act="del" class="danger">Delete</button>
      </div>
    </div>`).join('');
  empty(list.length ? '' : q ? 'No bookmarks match.' : osText('No bookmarks yet. Press ⌘D or click the ☆ in the address bar to add one.'));
}

async function renderHistory(q) {
  const list = await api.history.list({ query: q, limit: 1000 });
  let lastDay = '';
  const today = new Date().toDateString();
  const yesterday = new Date(Date.now() - 864e5).toDateString();
  $('list').innerHTML = list.map((e) => {
    const d = new Date(e.time);
    const day = d.toDateString();
    let head = '';
    if (day !== lastDay) {
      lastDay = day;
      const label = day === today ? 'Today' : day === yesterday ? 'Yesterday' : d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
      head = `<div class="day">${label}</div>`;
    }
    return `${head}<div class="row" data-url="${esc(e.url)}" data-time="${e.time}">
      <span class="time">${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
      <div class="main"><a href="${esc(e.url)}">${esc(e.title || e.url)}</a><div class="url">${esc(host(e.url))}</div></div>
      <div class="actions"><button data-act="del-one">Remove</button><button data-act="del-site" class="danger">Forget this site</button></div>
    </div>`;
  }).join('');
  empty(list.length ? '' : q ? 'Nothing in history matches.' : 'No history. (Private tabs are never recorded.)');
}

async function renderDownloads(list) {
  list = list || await api.downloads.list();
  $('list').innerHTML = list.map((d) => {
    const pct = d.total ? Math.round((d.received / d.total) * 100) : 0;
    const active = d.state === 'progressing' || d.state === 'paused';
    const status = { completed: size(d.total || d.received), cancelled: 'Cancelled', interrupted: 'Failed',
      paused: `Paused — ${size(d.received)} of ${size(d.total)}`,
      progressing: d.total ? `${size(d.received)} of ${size(d.total)} (${pct}%)` : size(d.received) }[d.state] || d.state;
    return `<div class="row" data-id="${d.id}">
      <span class="dot">${esc((d.file.split('.').pop() || '').slice(0, 3))}</span>
      <div class="main">
        <div>${esc(d.file)}${d.private ? ' <span class="url">· private tab</span>' : ''}</div>
        ${active ? `<div class="bar"><i style="width:${pct}%"></i></div>` : ''}
        <div class="status ${['cancelled', 'interrupted'].includes(d.state) ? 'bad' : ''}">${esc(status)}</div>
      </div>
      <div class="actions" style="opacity:1">
        ${d.state === 'completed' ? '<button data-act="open">Open</button><button data-act="show">' + osText('Show in Finder') + '</button>' : ''}
        ${active ? `<button data-act="pause">${d.state === 'paused' ? 'Resume' : 'Pause'}</button><button data-act="cancel" class="danger">Cancel</button>` : ''}
      </div>
    </div>`;
  }).join('');
  empty(list.length ? '' : 'No downloads this session. Files you download are saved to your Downloads folder.');
}

// Permissions that let an extension read/change what you see on websites deserve a closer look.
const BIG_PERMS = /^(<all_urls>|\*:\/\/\*\/\*|https?:\/\/\*\/\*|tabs|history|cookies|webRequest|webRequestBlocking|declarativeNetRequest\w*|scripting|debugger|nativeMessaging|proxy|management|downloads|clipboardRead|privacy|browsingData)$/;

async function renderExtensions(list) {
  list = list || await api.extensions.list();
  $('list').innerHTML = list.map((x) => `
    <div class="row ext ${x.enabled ? '' : 'off'}" data-id="${esc(x.id)}">
      <div class="ico">${x.icon ? `<img src="${esc(x.icon)}" alt="">` : '🧩'}</div>
      <div class="main">
        <div class="name">${esc(x.name)}<span class="ver">v${esc(x.version)} · ${x.source === 'store' ? 'Chrome Web Store' : 'from folder'}${x.manifestVersion === 2 ? ' · old format (MV2)' : ''}</span></div>
        <div class="desc">${esc(x.description)}</div>
        ${x.permissions.length ? `<div class="perms">${x.permissions.map((p) => `<span class="perm ${BIG_PERMS.test(p) ? 'big' : ''}" title="${BIG_PERMS.test(p) ? 'Powerful permission: can see or change data on websites/browser' : ''}">${esc(p)}</span>`).join('')}</div>` : ''}
      </div>
      <div class="actions">
        ${x.optionsUrl && x.enabled ? '<button data-act="ext-options">Options</button>' : ''}
        <button data-act="ext-remove" class="danger">Remove</button>
        <button class="switch" role="switch" aria-checked="${x.enabled}" aria-label="${esc(x.name)} enabled" data-act="ext-toggle" title="${x.enabled ? 'On — click to turn off' : 'Off — click to turn on'}"></button>
      </div>
    </div>`).join('');
  empty(list.length ? '' : 'No extensions yet. Get some from the Chrome Web Store, or load one from a folder.');
}

$('ext-store').onclick = () => api.extensions.openStore();
$('ext-folder').onclick = async () => {
  const r = await api.extensions.loadUnpacked();
  if (r.ok) $('ext-msg').textContent = `Added ${r.name}.`;
  else if (r.error) $('ext-msg').textContent = r.error;
  render();
};
$('ext-update').onclick = async () => {
  $('ext-msg').textContent = 'Checking for updates…';
  try { renderExtensions(await api.extensions.update()); $('ext-msg').textContent = 'Up to date.'; }
  catch (err) { $('ext-msg').textContent = 'Update check failed: ' + err.message; }
};

$('list').addEventListener('click', async (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  const row = btn.closest('.row');
  if (!row) return; // approval cards handle their own buttons
  const id = Number(row.dataset.id);
  switch (btn.dataset.act) {
    case 'del': await api.bookmarks.remove({ id }); break;
    case 'up': await api.bookmarks.move({ id, delta: -1 }); break;
    case 'down': await api.bookmarks.move({ id, delta: 1 }); break;
    case 'edit': return editBookmark(row, id);
    case 'del-one': await api.history.delete({ url: row.dataset.url, time: Number(row.dataset.time) }); break;
    case 'del-site': {
      const h = host(row.dataset.url);
      if (!confirm(`Remove every history entry for ${h}?`)) return;
      const all = await api.history.list({ query: h, limit: 100000 });
      for (const entry of all.filter((x) => host(x.url) === h)) await api.history.delete({ url: entry.url });
      break;
    }
    case 'ext-options': return api.extensions.openOptions(row.dataset.id);
    case 'ext-toggle':
      return renderExtensions(await api.extensions.setEnabled({ id: row.dataset.id, enabled: btn.getAttribute('aria-checked') !== 'true' }));
    case 'ext-remove': {
      const name = row.querySelector('.name').firstChild.textContent;
      if (!confirm(`Remove ${name}? Its settings and data will be deleted.`)) return;
      return renderExtensions(await api.extensions.remove(row.dataset.id));
    }
    case 'open': return api.downloads.open(id);
    case 'show': return api.downloads.show(id);
    case 'cancel': return api.downloads.cancel(id);
    case 'pause': return api.downloads.pause(id);
  }
  render();
});

async function editBookmark(row, id) {
  const b = (await api.bookmarks.list()).find((x) => x.id === id);
  if (!b) return;
  const main = row.querySelector('.main');
  main.innerHTML = `<input class="edit" id="et" value="${esc(b.title)}" placeholder="Name"><input class="edit" id="eu" value="${esc(b.url)}" placeholder="Address">`;
  row.querySelector('.actions').innerHTML = '<button data-save>Save</button><button data-cancel>Cancel</button>';
  row.querySelector('.actions').style.opacity = 1;
  const save = async () => { await api.bookmarks.update({ id, title: $('et').value.trim() || b.url, url: $('eu').value.trim() || b.url }); render(); };
  row.querySelector('[data-save]').onclick = save;
  row.querySelector('[data-cancel]').onclick = render;
  main.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') render(); });
  $('et').focus(); $('et').select();
}

$('action').onclick = async () => {
  if (view === 'history') {
    if (!confirm('Delete your entire browsing history? This cannot be undone.')) return;
    await api.history.clear();
  } else if (view === 'downloads') {
    await api.downloads.clear(); // files stay in your Downloads folder
  }
  render();
};
$('search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(render, 120); });
window.addEventListener('hashchange', () => setView(location.hash.slice(1)));

api.subscribe();
api.on('bookmarks-changed', () => view === 'bookmarks' && render());
api.on('history-changed', () => view === 'history' && render());
api.on('downloads-changed', (list) => view === 'downloads' && renderDownloads(list));
api.on('extensions-changed', () => view === 'extensions' && renderExtensions());
setView(location.hash.slice(1));
