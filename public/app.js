(() => {
'use strict';
const root = document.getElementById('app');
const T = { token: localStorage.getItem('ff_token') || '', types: [], map: {}, cleanups: [], shell: null, me: null };
const ROLE = { admin: 'Yönetici', editor: 'Editör', viewer: 'İzleyici' };
const canEdit = () => T.me && T.me.role !== 'viewer';
const isAdmin = () => T.me && T.me.role === 'admin';

// ---------- yardımcılar ----------
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  let value;
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') Object.assign(el.style, v);
    else if (k === 'value') value = v;
    else if (k === 'checked') el.checked = !!v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  if (value !== undefined) el.value = value;
  return el;
}
const fmt = (ms) => (ms ? new Date(ms).toLocaleString('tr-TR') : '—');
const dur = (a, b) => (b ? (b - a < 1000 ? `${b - a} ms` : `${((b - a) / 1000).toFixed(1)} sn`) : '…');
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
const TR = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', Ç: 'c', Ğ: 'g', İ: 'i', I: 'i', Ö: 'o', Ş: 's', Ü: 'u' };
const slug = (s) => String(s || '').replace(/[çğıöşüÇĞİIÖŞÜ]/g, (c) => TR[c]).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
const stLabel = { success: 'Başarılı', failed: 'Hatalı', running: 'Çalışıyor' };
const stBadge = (s) => h('span', { class: 'st ' + s }, stLabel[s] || s);
const pretty = (v) => JSON.stringify(v, null, 2);

function toast(msg, type) {
  const t = h('div', { class: 'toast ' + (type || '') }, msg);
  document.getElementById('toasts').append(t);
  setTimeout(() => t.remove(), 4000);
}
function logout() { T.token = ''; T.me = null; T.shell = null; localStorage.removeItem('ff_token'); if (location.hash) location.hash = ''; else route(); }

async function api(method, url, body) {
  const r = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json', ...(T.token ? { authorization: 'Bearer ' + T.token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && T.token) { logout(); throw new Error('Oturum süresi doldu'); }
  if (!r.ok) throw Object.assign(new Error(data.error || 'İstek başarısız'), { status: r.status });
  return data;
}
const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message, 'err'); } };


function openModal(title, content, mkButtons, wide) {
  const close = () => bg.remove();
  const bg = h('div', { class: 'modal-bg', onclick: (e) => e.target === bg && close() },
    h('div', { class: 'modal' + (wide ? ' wide' : '') }, h('h3', { style: { margin: 0 } }, title), content,
      h('div', { class: 'row' }, h('div', { class: 'sp' }), mkButtons ? mkButtons(close) : h('button', { class: 'btn', onclick: close }, 'Kapat'))));
  document.body.append(bg);
  return close;
}
const field = (label, input) => h('div', { class: 'field' }, h('label', { class: 'lbl' }, label), input);

function changePasswordModal() {
  const cur = h('input', { type: 'password' }); const nw = h('input', { type: 'password', placeholder: 'En az 8 karakter' });
  openModal('Şifremi değiştir', h('div', { class: 'insp', style: { padding: 0, border: 0 } }, field('Mevcut şifre', cur), field('Yeni şifre', nw)),
    (close) => [h('button', { class: 'btn', onclick: close }, 'İptal'), h('button', { class: 'btn pri', onclick: guard(async () => {
      await api('POST', '/api/me/password', { current: cur.value, next: nw.value }); close(); toast('Şifre güncellendi', 'ok');
    }) }, 'Kaydet')]);
}

// ---------- giriş & kabuk ----------
function renderLogin() {
  T.shell = null;
  const un = h('input', { type: 'text', placeholder: 'Kullanıcı adı', autocomplete: 'username', autofocus: true });
  const pw = h('input', { type: 'password', placeholder: 'Şifre', autocomplete: 'current-password' });
  const go = guard(async () => {
    const r = await api('POST', '/api/login', { username: un.value, password: pw.value });
    T.token = r.token; T.me = r.user; localStorage.setItem('ff_token', r.token); route();
  });
  pw.addEventListener('keydown', (e) => e.key === 'Enter' && go());
  un.addEventListener('keydown', (e) => e.key === 'Enter' && pw.focus());
  root.replaceChildren(h('div', { class: 'login' },
    h('div', { class: 'brand', style: { fontSize: '22px' } }, '⚡ FlowForge'),
    h('div', { class: 'mut' }, 'Görsel workflow otomasyon platformu'),
    un, pw, h('button', { class: 'btn pri', onclick: go }, 'Giriş yap')));
}

function ensureShell() {
  if (T.shell) return T.shell;
  const nav = h('div', { class: 'nav' });
  const badge = h('span', { class: 'badge', style: { display: 'none' } });
  const links = [['workflows', 'Workflow\'lar'], ['runs', 'Çalışma Geçmişi'], ['notifications', 'Bildirimler'], ['records', 'Veriler']];
  if (isAdmin()) links.push(['users', 'Kullanıcılar']);
  for (const [k, t] of links) nav.append(h('a', { href: '#/' + k, 'data-k': k }, t, k === 'notifications' ? badge : null));
  const main = h('div', { class: 'main' });
  root.replaceChildren(h('div', { class: 'shell' },
    h('div', { class: 'top' }, h('div', { class: 'brand' }, '⚡ FlowForge'), nav,
      h('span', { class: 'chip', title: T.me.username }, T.me.name, ' · ', ROLE[T.me.role]),
      h('button', { class: 'btn sm', onclick: changePasswordModal }, 'Şifre'), h('button', { class: 'btn sm', onclick: logout }, 'Çıkış')),
    main));
  T.shell = { main, nav, badge };
  return T.shell;
}

async function route() {
  T.cleanups.splice(0).forEach((f) => { try { f(); } catch { /* yoksay */ } });
  if (!T.token) return renderLogin();
  try {
    if (!T.me) T.me = await api('GET', '/api/me');
    if (!T.types.length) { T.types = await api('GET', '/api/node-types'); T.map = Object.fromEntries(T.types.map((t) => [t.type, t])); }
    const sh = ensureShell();
    const [, page = 'workflows', arg, arg2] = location.hash.split('/');
    sh.nav.querySelectorAll('a').forEach((a) => a.classList.toggle('act', a.dataset.k === (page === 'editor' ? 'workflows' : page)));
    sh.main.replaceChildren();
    sh.main.style.padding = page === 'editor' ? '0' : '';
    sh.main.style.overflow = page === 'editor' ? 'hidden' : '';
    api('GET', '/api/stats').then((s) => { sh.badge.textContent = s.unread; sh.badge.style.display = s.unread ? '' : 'none'; }).catch(() => {});
    const views = { workflows: vWorkflows, editor: vEditor, runs: vRuns, notifications: vNotifs, records: vRecords, users: vUsers };
    await (views[page] || vWorkflows)(sh.main, arg, arg2);
  } catch (e) { toast(e.message, 'err'); }
}
window.addEventListener('hashchange', route);

// ---------- Workflow listesi ----------
async function vWorkflows(main) {
  const [list, s] = await Promise.all([api('GET', '/api/workflows'), api('GET', '/api/stats')]);
  const stat = (n, l) => h('div', { class: 'stat' }, h('b', {}, n), h('span', {}, l));
  const trName = { manual: 'Manuel', webhook: 'Webhook', schedule: 'Zamanlı' };
  const ed = canEdit();
  const create = guard(async () => { const r = await api('POST', '/api/workflows', { name: 'Yeni Workflow' }); location.hash = '#/editor/' + r.id; });
  const fileIn = h('input', { type: 'file', accept: '.json,application/json', style: { display: 'none' }, onchange: guard(async (e) => {
    const f = e.target.files[0]; if (!f) return;
    let o; try { o = JSON.parse(await f.text()); } catch { throw new Error('Dosya geçerli bir JSON değil'); }
    if (!o || o.format !== 'flowforge.workflow' || !o.graph) throw new Error('Bu bir FlowForge workflow dosyası değil');
    const r = await api('POST', '/api/workflows', { name: String(o.name || 'İçe aktarılan').slice(0, 100) + ' (içe aktarıldı)', description: o.description, graph: o.graph });
    toast('İçe aktarıldı. Gizli alanları (token, webhook URL) yeniden girin.', 'ok'); location.hash = '#/editor/' + r.id;
  }) });
  main.append(h('div', { class: 'wrap' },
    h('div', { class: 'row', style: { marginBottom: '16px' } }, h('h1', { style: { margin: 0 } }, 'Workflow\'lar'), h('div', { class: 'sp' }),
      ed ? [fileIn, h('button', { class: 'btn', onclick: () => fileIn.click() }, '⬆ İçe aktar'), h('button', { class: 'btn pri', onclick: create }, '+ Yeni Workflow')] : h('span', { class: 'tag' }, 'Salt okunur')),
    h('div', { class: 'stats' }, stat(s.workflows, 'Toplam workflow'), stat(s.active, 'Aktif'), stat(s.runs24h, 'Son 24s çalışma'), stat(s.failed24h, 'Son 24s hata')),
    list.length ? h('div', { class: 'grid' }, list.map((w) => {
      const sw = h('div', { class: 'switch' + (w.enabled ? ' on' : '') + (ed ? '' : ' ro'), title: 'Aktif/Pasif', onclick: ed ? guard(async () => {
        await api('PATCH', '/api/workflows/' + w.id, { enabled: !w.enabled }); route();
      }) : null });
      return h('div', { class: 'card' },
        h('div', { class: 'row' }, h('h3', {}, w.name), h('div', { class: 'sp' }), sw),
        h('div', { class: 'mut' }, w.description || '—'),
        h('div', {}, h('span', { class: 'tag' }, w.nodeCount + ' adım'), w.triggers.map((t) => h('span', { class: 'tag' }, trName[t] || t))),
        h('div', { class: 'mut' }, w.lastRun ? ['Son çalışma: ', stBadge(w.lastRun.status), ' ', fmt(w.lastRun.started_at)] : 'Henüz çalışmadı'),
        h('div', { class: 'row' },
          h('a', { class: 'btn sm pri', href: '#/editor/' + w.id }, ed ? 'Düzenle' : 'Görüntüle'),
          h('a', { class: 'btn sm', href: '#/runs/wf/' + w.id }, 'Geçmiş'),
          ed ? h('button', { class: 'btn sm', onclick: guard(async () => { const r = await api('POST', `/api/workflows/${w.id}/duplicate`); toast('Kopyalandı', 'ok'); location.hash = '#/editor/' + r.id; }) }, 'Kopyala') : null,
          h('div', { class: 'sp' }),
          ed ? h('button', { class: 'btn sm danger', onclick: guard(async () => {
            if (!confirm(`"${w.name}" silinsin mi?`)) return;
            await api('DELETE', '/api/workflows/' + w.id); route();
          }) }, 'Sil') : null));
    })) : h('div', { class: 'mut' }, 'Henüz workflow yok.')));
}

// ---------- Görsel editör ----------
async function vEditor(main, id) {
  const wf = await api('GET', '/api/workflows/' + id);
  const g = wf.graph;
  const W = 190, H = 72;
  let sel = null, dirty = false, view = { x: 60, y: 60, k: 1 }, drag = null, pan = null, conn = null;
  const state = { name: wf.name, enabled: wf.enabled };
  let baseUpdated = wf.updated_at;
  const RO = !canEdit();
  const markDirty = () => { if (RO) return; dirty = true; saveBtn.classList.add('pri'); };
  const nodeById = (nid) => g.nodes.find((n) => n.id === nid);

  // Geri al / yinele (anlık görüntü yığını)
  const snap = () => JSON.stringify({ nodes: g.nodes, edges: g.edges });
  const hist = [snap()]; let hi = 0; let hTimer = null;
  const updUndo = () => { undoBtn.disabled = hi <= 0; redoBtn.disabled = hi >= hist.length - 1; };
  function checkpoint() {
    clearTimeout(hTimer);
    const sn = snap();
    if (sn === hist[hi]) return;
    hist.splice(hi + 1); hist.push(sn);
    if (hist.length > 100) hist.shift();
    hi = hist.length - 1; updUndo();
  }
  const checkpointSoon = () => { clearTimeout(hTimer); hTimer = setTimeout(checkpoint, 500); };
  function restoreSnap(sn) {
    const o = JSON.parse(sn); g.nodes = o.nodes; g.edges = o.edges;
    if (sel && sel.k === 'node' && !nodeById(sel.id)) sel = null;
    if (sel && sel.k === 'edge' && !g.edges.some((e) => e.id === sel.id)) sel = null;
    renderNodes(); renderInspector(); markDirty(); updUndo();
  }
  function undo() { checkpoint(); if (hi > 0) { hi--; restoreSnap(hist[hi]); } }
  function redo() { if (hi < hist.length - 1) { hi++; restoreSnap(hist[hi]); } }

  // Üst çubuk
  const nameIn = h('input', { class: 'name', value: wf.name, disabled: RO, oninput: (e) => { state.name = e.target.value; markDirty(); } });
  const sw = h('div', { class: 'switch' + (wf.enabled ? ' on' : '') + (RO ? ' ro' : ''), title: 'Aktif: webhook ve zamanlayıcı çalışır', onclick: () => { if (RO) return; state.enabled = !state.enabled; sw.classList.toggle('on', state.enabled); markDirty(); } });
  const hookUrl = () => `${location.origin}/hook/${wf.id}/${wf.webhook_token}`;
  const hookBtn = h('button', { class: 'btn sm', title: 'Webhook URL\'sini kopyala', onclick: () => {
    const u = hookUrl();
    (navigator.clipboard ? navigator.clipboard.writeText(u).then(() => toast('Webhook URL kopyalandı', 'ok')) : Promise.reject()).catch(() => prompt('Webhook URL (POST):', u));
  } }, '🔗 Webhook URL');
  const save = async () => {
    const body = { name: state.name, enabled: state.enabled, graph: g, base_updated_at: baseUpdated };
    try {
      let r;
      try { r = await api('PUT', '/api/workflows/' + wf.id, body); }
      catch (e) {
        if (e.status === 409 && confirm(e.message + '\n\nYine de bu sürümle üzerine yazılsın mı? (Önceki hali "Sürümler"den geri yüklenebilir.)')) r = await api('PUT', '/api/workflows/' + wf.id, { ...body, force: true });
        else throw e;
      }
      baseUpdated = r.updated_at; dirty = false; saveBtn.classList.remove('pri');
      toast(r.versioned ? 'Kaydedildi (yeni sürüm oluşturuldu)' : 'Kaydedildi', 'ok');
    } catch (e) { toast(e.message, 'err'); }
  };
  const saveBtn = h('button', { class: 'btn', disabled: RO, onclick: save }, 'Kaydet');
  const undoBtn = h('button', { class: 'btn sm', title: 'Geri al (Ctrl+Z)', disabled: true, onclick: undo }, '↶');
  const redoBtn = h('button', { class: 'btn sm', title: 'Yinele (Ctrl+Shift+Z)', disabled: true, onclick: redo }, '↷');

  const exportWf = () => {
    const nodes = g.nodes.map((n) => {
      const keys = T.map[n.type].fields.filter((f) => f.secret).map((f) => f.key);
      const config = { ...n.config }; keys.forEach((k) => { if (k in config) config[k] = ''; });
      return { ...n, config };
    });
    const data = { format: 'flowforge.workflow', version: 1, exported_at: new Date().toISOString(), name: state.name, description: wf.description, graph: { nodes, edges: g.edges } };
    const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })), download: (slug(state.name) || 'workflow') + '.flowforge.json' });
    document.body.append(a); a.click(); a.remove();
    toast('Dışa aktarıldı. Gizli alanlar (token, webhook URL, başlıklar) dosyaya yazılmadı.', 'ok');
  };

  const showVersions = guard(async () => {
    const vs = await api('GET', `/api/workflows/${wf.id}/versions`);
    openModal('Sürüm geçmişi', h('div', { class: 'vlist' }, vs.map((v, i) => h('div', { class: 'vrow' },
      h('div', { style: { flex: '1' } }, h('b', {}, `v${v.version}`), i === 0 ? h('span', { class: 'tag', style: { marginLeft: '8px' } }, 'güncel') : null,
        h('div', {}, v.summary, v.note ? ` · ${v.note}` : ''), h('div', { class: 'mut' }, `${fmt(v.created_at)} · ${v.author_name || '—'} · ${v.nodeCount} adım`)),
      (!RO && i > 0) ? h('button', { class: 'btn sm', onclick: guard(async () => {
        if (!confirm(`v${v.version} sürümüne geri yüklensin mi?${dirty ? '\nKaydedilmemiş değişiklikler kaybolacak.' : ''}\n(Mevcut hal de sürüm geçmişinde kalır.)`)) return;
        await api('POST', `/api/workflows/${wf.id}/versions/${v.version}/restore`); dirty = false; toast(`v${v.version} geri yüklendi`, 'ok'); document.querySelector('.modal-bg')?.remove(); route();
      }) }, 'Geri yükle') : null))), null, true);
  });

  const testRun = () => {
    const key = 'ff_test_' + wf.id;
    const ta = h('textarea', { style: { minHeight: '130px' } });
    ta.value = localStorage.getItem(key) || '{\n  "body": { "email": "ali@example.com", "name": "Ali" }\n}';
    openModal('Test çalıştır', h('div', { class: 'insp', style: { padding: 0, border: 0 } },
      h('div', { class: 'mut' }, 'Tetikleyiciye giden veri (JSON). Webhook için { "body": {...} } biçimi kullanılır.'), ta),
    (close) => [h('button', { class: 'btn', onclick: close }, 'İptal'), h('button', { class: 'btn pri', onclick: guard(async () => {
      let input; try { input = JSON.parse(ta.value || '{}'); } catch { throw new Error('Geçerli bir JSON girin'); }
      localStorage.setItem(key, ta.value);
      if (dirty) await save();
      const r = await api('POST', `/api/workflows/${wf.id}/run`, { input });
      close(); location.hash = '#/runs/' + r.id;
    }) }, '▶ Çalıştır')]);
  };
  const topbar = h('div', { class: 'ed-top' },
    h('a', { class: 'btn sm', href: '#/workflows', onclick: (e) => { if (dirty && !confirm('Kaydedilmemiş değişiklikler var. Çıkılsın mı?')) e.preventDefault(); } }, '← Geri'),
    nameIn, h('span', { class: 'mut' }, 'Aktif'), sw, RO ? h('span', { class: 'tag' }, 'Salt okunur') : [undoBtn, redoBtn], h('div', { class: 'sp' }),
    !RO ? hookBtn : null, h('button', { class: 'btn sm', onclick: showVersions }, '🕘 Sürümler'), h('button', { class: 'btn sm', onclick: exportWf }, '⬇ Dışa aktar'),
    h('a', { class: 'btn sm', href: '#/runs/wf/' + wf.id }, 'Geçmiş'), RO ? null : [saveBtn, h('button', { class: 'btn pri', onclick: testRun }, '▶ Test Et')]);

  // Palet
  const pal = h('div', { class: 'pal' });
  if (RO) pal.append(h('div', { class: 'mut' }, 'Salt okunur modda düzenleme yapamazsınız. Düzenleme için Editör veya Yönetici rolü gerekir.'));
  else for (const cat of [...new Set(T.types.map((t) => t.category))]) {
    pal.append(h('h4', {}, cat));
    for (const t of T.types.filter((x) => x.category === cat)) {
      pal.append(h('div', { class: 'pal-i', draggable: 'true', title: t.description, style: { borderLeftColor: t.color },
        ondragstart: (e) => e.dataTransfer.setData('text/plain', t.type),
        onclick: () => { const r = canvas.getBoundingClientRect(); addNode(t.type, toWorld(r.left + r.width / 2 - W / 2, r.top + r.height / 2 - H / 2)); } },
        h('span', {}, t.icon), h('span', {}, t.label)));
    }
  }

  // Tuval
  const svgNS = 'http://www.w3.org/2000/svg';
  const edgesSvg = document.createElementNS(svgNS, 'svg');
  edgesSvg.setAttribute('class', 'edges');
  const world = h('div', { class: 'world' }, edgesSvg);
  const canvas = h('div', { class: 'canvas' }, world);
  const insp = h('div', { class: 'insp' });

  const applyView = () => { world.style.transform = `translate(${view.x}px,${view.y}px) scale(${view.k})`; };
  const toWorld = (cx, cy) => { const r = canvas.getBoundingClientRect(); return { x: (cx - r.left - view.x) / view.k, y: (cy - r.top - view.y) / view.k }; };
  const outPos = (n, port) => { const d = T.map[n.type]; const i = Math.max(d.outputs.indexOf(port), 0); return { x: n.x + W, y: n.y + (H * (i + 1)) / (d.outputs.length + 1) }; };
  const inPos = (n) => ({ x: n.x, y: n.y + H / 2 });
  const curve = (a, b) => `M${a.x},${a.y} C${a.x + 70},${a.y} ${b.x - 70},${b.y} ${b.x},${b.y}`;

  function renderEdges() {
    edgesSvg.replaceChildren();
    const mk = (d, cls) => { const p = document.createElementNS(svgNS, 'path'); p.setAttribute('d', d); if (cls) p.setAttribute('class', cls); return p; };
    for (const e of g.edges) {
      const a = nodeById(e.from), b = nodeById(e.to);
      if (!a || !b) continue;
      const d = curve(outPos(a, e.fromPort || 'out'), inPos(b));
      edgesSvg.append(mk(d, sel && sel.k === 'edge' && sel.id === e.id ? 'sel' : ''));
      const hit = mk(d, 'hit'); hit.dataset.edge = e.id; edgesSvg.append(hit);
    }
    if (conn && conn.to) edgesSvg.append(mk(curve(outPos(nodeById(conn.from), conn.port), conn.to), 'tmp'));
  }

  function summary(n) {
    const d = T.map[n.type]; const c = n.config || {};
    for (const f of d.fields) {
      if (['text', 'textarea'].includes(f.type)) {
        const v = c[f.key] !== undefined ? c[f.key] : f.default;
        if (v) return (n.type === 'action.http' ? (c.method || 'GET') + ' ' : '') + String(v).replace(/\s+/g, ' ');
      }
    }
    return d.label;
  }

  function renderNodes() {
    world.querySelectorAll('.node').forEach((x) => x.remove());
    for (const n of g.nodes) {
      const d = T.map[n.type];
      world.append(h('div', { class: 'node' + (sel && sel.k === 'node' && sel.id === n.id ? ' sel' : ''), 'data-id': n.id, style: { left: n.x + 'px', top: n.y + 'px', borderColor: d.color } },
        h('div', { class: 'node-head', style: { background: d.color } }, h('span', {}, d.icon), h('b', {}, n.label || d.label)),
        h('div', { class: 'node-sub' }, summary(n)),
        d.inputs ? h('div', { class: 'port in' }) : null,
        d.outputs.map((o, i) => h('div', { class: 'port out', 'data-node': n.id, 'data-port': o, style: { top: (H * (i + 1)) / (d.outputs.length + 1) - 7 + 'px' } },
          d.outputs.length > 1 ? h('span', { class: 'plabel' }, o === 'true' ? 'Evet' : 'Hayır') : null))));
    }
    renderEdges();
  }

  function addNode(type, pos) {
    if (RO) return;
    const d = T.map[type];
    const config = {};
    for (const f of d.fields) if (f.default !== undefined) config[f.key] = f.default;
    const n = { id: uid(), type, label: '', x: Math.round(pos.x), y: Math.round(pos.y), config };
    g.nodes.push(n); markDirty(); checkpoint(); select({ k: 'node', id: n.id });
  }
  function removeSel() {
    if (!sel || RO) return;
    if (sel.k === 'node') { g.nodes.splice(g.nodes.findIndex((n) => n.id === sel.id), 1); g.edges = g.edges.filter((e) => e.from !== sel.id && e.to !== sel.id); }
    else g.edges = g.edges.filter((e) => e.id !== sel.id);
    markDirty(); checkpoint(); select(null);
  }
  function select(s) { sel = s; renderNodes(); renderInspector(); }

  function renderInspector() {
    insp.replaceChildren();
    if (sel && sel.k === 'node') {
      const n = nodeById(sel.id); const d = T.map[n.type];
      insp.append(h('h3', {}, d.icon + ' ' + d.label), h('div', { class: 'mut' }, d.description),
        h('div', { class: 'field' }, h('label', { class: 'lbl' }, 'Adım adı'),
          h('input', { value: n.label, placeholder: d.label, disabled: RO, oninput: (e) => { n.label = e.target.value; markDirty(); checkpointSoon(); renderNodes(); aliasEl.textContent = 'nodes.' + (slug(n.label || d.label)); } })));
      for (const f of d.fields) {
        const cur = n.config[f.key] !== undefined ? n.config[f.key] : f.default;
        const set = (v) => { if (RO) return; n.config[f.key] = v; markDirty(); checkpointSoon(); renderNodes(); };
        let input;
        if (f.type === 'select') input = h('select', { value: cur, disabled: RO, onchange: (e) => set(e.target.value) }, f.options.map(([v, l]) => h('option', { value: v }, l)));
        else if (f.type === 'checkbox') input = h('input', { type: 'checkbox', disabled: RO, checked: cur === true || cur === 'true', onchange: (e) => set(e.target.checked) });
        else if (f.type === 'textarea' || f.type === 'json') input = h('textarea', { disabled: RO, value: cur == null ? '' : typeof cur === 'string' ? cur : pretty(cur), placeholder: f.type === 'json' ? '{ }' : '', oninput: (e) => set(e.target.value) });
        else input = h('input', { disabled: RO, type: f.type === 'number' ? 'number' : 'text', value: cur == null ? '' : cur, placeholder: f.placeholder || '', oninput: (e) => set(f.type === 'number' ? Number(e.target.value) : e.target.value) });
        insp.append(h('div', { class: 'field' }, h('label', { class: 'lbl' }, f.label), input));
      }
      const aliasEl = h('span', { class: 'code' }, 'nodes.' + slug(n.label || d.label));
      insp.append(h('div', { class: 'hint' }, 'Bu adımın çıktısına şöyle erişilir: ', aliasEl, h('br'), 'veya ', h('span', { class: 'code' }, 'last'), ' (bir önceki çıktı).'),
        RO ? null : h('button', { class: 'btn danger', onclick: removeSel }, 'Adımı sil'));
    } else if (sel && sel.k === 'edge') {
      insp.append(h('h3', {}, 'Bağlantı'), RO ? null : h('button', { class: 'btn danger', onclick: removeSel }, 'Bağlantıyı sil'));
    } else {
      insp.append(h('h3', {}, 'Nasıl kullanılır?'),
        h('div', { class: 'hint' }, '• Soldan adım sürükleyin veya tıklayın.', h('br'), '• Bir adımın sağ noktasından başka adımın üzerine sürükleyerek bağlayın.', h('br'),
          '• Kaydırmak için boşluğu sürükleyin, yakınlaştırmak için tekerlek.', h('br'), '• Delete: sil · Ctrl+Z: geri al · Ctrl+Shift+Z: yinele · Ctrl+S: kaydet'),
        h('h3', {}, 'Şablon değişkenleri'),
        h('div', { class: 'hint' }, h('span', { class: 'code' }, '{{trigger.body.email}}'), ' tetikleyici verisi', h('br'),
          h('span', { class: 'code' }, '{{nodes.adim_adi.body}}'), ' önceki adım çıktısı', h('br'),
          h('span', { class: 'code' }, '{{vars.isim}}'), ' "Değişken Ata" ile atananlar', h('br'),
          h('span', { class: 'code' }, '{{last}}'), ' son çıktı'),
        g.nodes.some((n) => n.type === 'trigger.webhook') ? h('div', { class: 'hint' }, 'Webhook (POST, JSON):', h('br'), h('span', { class: 'code' }, hookUrl()), h('br'), 'Workflow aktif olmalı. Sonucu beklemek için sonuna ', h('span', { class: 'code' }, '?wait=true'), ' ekleyin.') : null);
    }
  }

  // Etkileşimler
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const t = e.target;
    if (t.dataset && t.dataset.edge) { select({ k: 'edge', id: t.dataset.edge }); return; }
    const port = t.closest('.port.out');
    if (port && !RO) { conn = { from: port.dataset.node, port: port.dataset.port, to: null }; e.preventDefault(); return; }
    const el = t.closest('.node');
    if (el) {
      const n = nodeById(el.dataset.id);
      if (!(sel && sel.k === 'node' && sel.id === n.id)) select({ k: 'node', id: n.id });
      if (RO) return;
      const p = toWorld(e.clientX, e.clientY);
      drag = { id: n.id, dx: p.x - n.x, dy: p.y - n.y, moved: false };
      return;
    }
    if (sel) select(null);
    pan = { sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y };
    canvas.classList.add('panning');
  });
  const onMove = (e) => {
    if (drag) {
      const n = nodeById(drag.id); const p = toWorld(e.clientX, e.clientY);
      n.x = Math.round(p.x - drag.dx); n.y = Math.round(p.y - drag.dy); drag.moved = true;
      const el = world.querySelector(`.node[data-id="${n.id}"]`);
      if (el) { el.style.left = n.x + 'px'; el.style.top = n.y + 'px'; }
      renderEdges();
    } else if (pan) { view.x = pan.vx + e.clientX - pan.sx; view.y = pan.vy + e.clientY - pan.sy; applyView(); }
    else if (conn) { conn.to = toWorld(e.clientX, e.clientY); renderEdges(); }
  };
  const onUp = (e) => {
    if (drag && drag.moved) { markDirty(); checkpoint(); }
    if (conn) {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const tn = el && el.closest && el.closest('.node');
      if (tn) {
        const to = tn.dataset.id; const target = nodeById(to);
        if (to !== conn.from && T.map[target.type].inputs && !g.edges.some((x) => x.from === conn.from && (x.fromPort || 'out') === conn.port && x.to === to)) {
          g.edges.push({ id: uid(), from: conn.from, fromPort: conn.port, to }); markDirty(); checkpoint();
        }
      }
      conn = null; renderEdges();
    }
    drag = null; pan = null; canvas.classList.remove('panning');
  };
  const onKey = (e) => {
    if ((e.key === 'Delete' || e.key === 'Backspace') && sel && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); removeSel(); }
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (!RO) save(); }
    if (!RO && !typing && (e.ctrlKey || e.metaKey)) {
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
      else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); redo(); }
    }
  };
  const onUnload = (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp);
  document.addEventListener('keydown', onKey); window.addEventListener('beforeunload', onUnload);
  T.cleanups.push(() => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); document.removeEventListener('keydown', onKey); window.removeEventListener('beforeunload', onUnload); });

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = canvas.getBoundingClientRect();
    const k = Math.min(1.6, Math.max(0.4, view.k * (e.deltaY < 0 ? 1.1 : 0.9)));
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    view.x = mx - ((mx - view.x) / view.k) * k; view.y = my - ((my - view.y) / view.k) * k; view.k = k; applyView();
  }, { passive: false });
  canvas.addEventListener('dragover', (e) => e.preventDefault());
  canvas.addEventListener('drop', (e) => {
    e.preventDefault();
    const type = e.dataTransfer.getData('text/plain');
    if (!RO && T.map[type]) { const p = toWorld(e.clientX, e.clientY); addNode(type, { x: p.x - W / 2, y: p.y - H / 2 }); }
  });

  main.append(h('div', { class: 'ed-wrap' }, topbar, h('div', { class: 'ed', style: { flex: '1', minHeight: '0' } }, pal, canvas, insp)));
  applyView(); renderNodes(); renderInspector();
}

// ---------- Çalışma geçmişi ----------
async function vRuns(main, arg, arg2) {
  if (arg && arg !== 'wf') return vRunDetail(main, arg);
  const wfs = await api('GET', '/api/workflows');
  const f = { wf: arg === 'wf' ? arg2 : '', status: '' };
  const body = h('tbody');
  const load = async () => {
    const q = new URLSearchParams(); if (f.wf) q.set('workflow_id', f.wf); if (f.status) q.set('status', f.status);
    const rows = await api('GET', '/api/runs?' + q);
    body.replaceChildren(...(rows.length ? rows.map((r) => h('tr', { class: 'click', onclick: () => { location.hash = '#/runs/' + r.id; } },
      h('td', {}, r.workflow_name), h('td', {}, stBadge(r.status)), h('td', {}, r.trigger + (r.triggered_by ? ` · ${r.triggered_by}` : '')), h('td', {}, fmt(r.started_at)), h('td', {}, dur(r.started_at, r.finished_at)),
      h('td', { class: 'mut' }, r.error || ''))) : [h('tr', {}, h('td', { colspan: 6, class: 'mut' }, 'Kayıt yok'))]));
  };
  main.append(h('div', { class: 'wrap' }, h('h1', {}, 'Çalışma Geçmişi'),
    h('div', { class: 'filters' },
      h('select', { value: f.wf, onchange: (e) => { f.wf = e.target.value; load(); } }, h('option', { value: '' }, 'Tüm workflow\'lar'), wfs.map((w) => h('option', { value: w.id }, w.name))),
      h('select', { value: '', onchange: (e) => { f.status = e.target.value; load(); } }, h('option', { value: '' }, 'Tüm durumlar'), h('option', { value: 'success' }, 'Başarılı'), h('option', { value: 'failed' }, 'Hatalı'))),
    h('table', {}, h('thead', {}, h('tr', {}, ['Workflow', 'Durum', 'Tetikleyici', 'Başlangıç', 'Süre', 'Hata'].map((x) => h('th', {}, x)))), body)));
  await load();
  const t = setInterval(() => load().catch(() => {}), 5000);
  T.cleanups.push(() => clearInterval(t));
}

async function vRunDetail(main, id) {
  const r = await api('GET', '/api/runs/' + id);
  main.append(h('div', { class: 'wrap' },
    h('div', { class: 'row', style: { marginBottom: '12px' } }, h('a', { class: 'btn sm', href: '#/runs' }, '← Geçmiş'), h('h1', { style: { margin: 0 } }, r.workflow_name), stBadge(r.status)),
    h('div', { class: 'mut', style: { marginBottom: '14px' } }, `${fmt(r.started_at)} · ${dur(r.started_at, r.finished_at)} · tetikleyici: ${r.trigger}${r.triggered_by ? ' (' + r.triggered_by + ')' : ''}`),
    r.error ? h('div', { class: 'notif error' }, h('b', {}, 'Hata: '), r.error) : null,
    h('h3', {}, 'Adımlar'),
    r.steps.map((s) => h('details', { open: s.status === 'failed' },
      h('summary', {}, stBadge(s.status), h('b', {}, s.node_label), h('span', { class: 'mut' }, s.node_type), h('span', { class: 'sp' }), h('span', { class: 'mut' }, `${s.duration_ms} ms${s.attempts > 1 ? ' · ' + s.attempts + ' deneme' : ''}`)),
      h('div', {}, s.error ? h('pre', { style: { color: '#fca5a5' } }, s.error) : null,
        h('div', { class: 'lbl' }, 'Ayarlar (çözümlenmiş)'), h('pre', {}, pretty(s.input)),
        h('div', { class: 'lbl' }, 'Çıktı'), h('pre', {}, pretty(s.output))))),
    h('h3', {}, 'Tetikleyici verisi'), h('pre', {}, pretty(r.input))));
}

// ---------- Bildirimler & Veriler ----------
async function vNotifs(main) {
  const list = await api('GET', '/api/notifications');
  main.append(h('div', { class: 'wrap' },
    h('div', { class: 'row', style: { marginBottom: '14px' } }, h('h1', { style: { margin: 0 } }, 'Bildirimler'), h('div', { class: 'sp' }),
      canEdit() ? h('button', { class: 'btn sm', onclick: guard(async () => { await api('POST', '/api/notifications/read-all'); route(); }) }, 'Tümünü okundu işaretle') : null),
    list.length ? list.map((n) => h('div', { class: `notif ${n.level}${n.is_read ? '' : ' unread'}` }, h('b', {}, n.title), h('div', {}, n.message), h('div', { class: 'mut' }, fmt(n.created_at))))
      : h('div', { class: 'mut' }, 'Bildirim yok.')));
}

async function vRecords(main, col) {
  const d = await api('GET', '/api/records' + (col ? '?collection=' + encodeURIComponent(col) : ''));
  const keys = [...new Set(d.items.flatMap((i) => Object.keys(i.data)))].slice(0, 8);
  main.append(h('div', { class: 'wrap' }, h('h1', {}, 'Veriler (Veritabanı node\'u kayıtları)'),
    d.collections.length ? h('div', { class: 'filters' }, h('select', { value: d.collection, onchange: (e) => { location.hash = '#/records/' + e.target.value; } }, d.collections.map((c) => h('option', { value: c.collection }, `${c.collection} (${c.c})`)))) : null,
    d.items.length ? h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, '#'), keys.map((k) => h('th', {}, k)), h('th', {}, 'Tarih'))),
      h('tbody', {}, d.items.map((i) => h('tr', {}, h('td', {}, i.id), keys.map((k) => h('td', {}, i.data[k] == null ? '' : typeof i.data[k] === 'object' ? JSON.stringify(i.data[k]) : String(i.data[k]))), h('td', { class: 'mut' }, fmt(i.created_at))))))
      : h('div', { class: 'mut' }, 'Henüz kayıt yok. "Veritabanı" node\'u içeren bir workflow çalıştırın.')));
}

// ---------- Kullanıcı yönetimi (yönetici) ----------
async function vUsers(main) {
  if (!isAdmin()) { location.hash = '#/workflows'; return; }
  const users = await api('GET', '/api/users');
  const roleSel = (cur, on) => h('select', { value: cur, onchange: on }, ['admin', 'editor', 'viewer'].map((r) => h('option', { value: r }, ROLE[r])));

  const addUser = () => {
    const un = h('input', { placeholder: 'ornek.kullanici' }), nm = h('input', { placeholder: 'Ad Soyad' });
    const pw = h('input', { type: 'password', placeholder: 'En az 8 karakter' }); const rl = roleSel('editor');
    openModal('Yeni kullanıcı', h('div', { class: 'insp', style: { padding: 0, border: 0 } }, field('Kullanıcı adı', un), field('Ad', nm), field('Şifre', pw), field('Rol', rl)),
      (close) => [h('button', { class: 'btn', onclick: close }, 'İptal'), h('button', { class: 'btn pri', onclick: guard(async () => {
        await api('POST', '/api/users', { username: un.value, name: nm.value, password: pw.value, role: rl.value }); close(); toast('Kullanıcı oluşturuldu', 'ok'); route();
      }) }, 'Oluştur')]);
  };
  const resetPw = (u) => {
    const pw = h('input', { type: 'password', placeholder: 'En az 8 karakter' });
    openModal(`Şifre sıfırla: ${u.username}`, h('div', { class: 'insp', style: { padding: 0, border: 0 } }, field('Yeni şifre', pw)),
      (close) => [h('button', { class: 'btn', onclick: close }, 'İptal'), h('button', { class: 'btn pri', onclick: guard(async () => {
        await api('PUT', '/api/users/' + u.id, { password: pw.value }); close(); toast('Şifre güncellendi', 'ok');
      }) }, 'Kaydet')]);
  };
  const upd = (u, patch) => guard(async () => { try { await api('PUT', '/api/users/' + u.id, patch); } finally { route(); } })();

  main.append(h('div', { class: 'wrap' },
    h('div', { class: 'row', style: { marginBottom: '14px' } }, h('h1', { style: { margin: 0 } }, 'Kullanıcılar'), h('div', { class: 'sp' }), h('button', { class: 'btn pri', onclick: addUser }, '+ Yeni kullanıcı')),
    h('div', { class: 'hint', style: { marginBottom: '14px' } }, h('b', {}, 'Roller: '), 'Yönetici: her şey + kullanıcı yönetimi · Editör: workflow oluştur/düzenle/çalıştır/sil · İzleyici: yalnızca görüntüleme (gizli alanlar maskelenir).'),
    h('table', {}, h('thead', {}, h('tr', {}, ['Kullanıcı', 'Rol', 'Aktif', 'Son giriş', ''].map((x) => h('th', {}, x)))),
      h('tbody', {}, users.map((u) => h('tr', {},
        h('td', {}, h('b', {}, u.name), h('div', { class: 'mut' }, u.username)),
        h('td', {}, Object.assign(roleSel(u.role, (e) => upd(u, { role: e.target.value })), {}), null),
        h('td', {}, h('div', { class: 'switch' + (u.disabled ? '' : ' on'), onclick: () => upd(u, { disabled: !u.disabled }) })),
        h('td', { class: 'mut' }, fmt(u.last_login)),
        h('td', {}, h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => resetPw(u) }, 'Şifre'),
          u.id === T.me.id ? null : h('button', { class: 'btn sm danger', onclick: guard(async () => {
            if (!confirm(`"${u.username}" silinsin mi?`)) return; await api('DELETE', '/api/users/' + u.id); route();
          }) }, 'Sil')))))))));
  // select değerlerini ayarla (h() value'yu çocuklardan sonra uygular, burada elle garanti et)
  main.querySelectorAll('tbody select').forEach((sel, i) => { sel.value = users[i].role; });
}

route();
})();
