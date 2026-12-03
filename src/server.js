const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Minimal .env yükleyici (bağımlılıksız)
const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/i);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/\s+#.*$/, '').replace(/^["']|["']$/g, '');
  }
}

const express = require('express');
const cron = require('node-cron');
const db = require('./db');
const auth = require('./auth');
const engine = require('./engine');
const scheduler = require('./scheduler');
const { NODE_TYPES, describeTypes, maskGraph } = require('./nodes');

const bad = (m, status = 400) => Object.assign(new Error(m), { status });
const app = express();
app.set('trust proxy', process.env.TRUST_PROXY ? Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY : false);
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'");
  next();
});
app.use(express.json({ limit: '1mb' }));

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const j = (s, f = null) => { try { return s == null ? f : JSON.parse(s); } catch { return f; } };
const SYSTEM = { id: null, name: 'Sistem' };

// ---------- Graph doğrulama ----------
function validateGraph(g) {
  if (!g || !Array.isArray(g.nodes) || !Array.isArray(g.edges)) throw bad('Geçersiz graph');
  if (g.nodes.length > 200 || g.edges.length > 500) throw bad('Graph çok büyük');
  const ids = new Map();
  const nodes = g.nodes.map((n) => {
    const def = NODE_TYPES[n && n.type];
    if (!def) throw bad(`Bilinmeyen node tipi: ${n && n.type}`);
    if (typeof n.id !== 'string' || !n.id || ids.has(n.id)) throw bad('Node id geçersiz veya tekrarlı');
    ids.set(n.id, def);
    if (n.type === 'trigger.schedule' && !cron.validate(String((n.config && n.config.cron) || ''))) {
      throw bad(`Geçersiz cron ifadesi: "${(n.config && n.config.cron) || ''}"`);
    }
    return {
      id: n.id, type: n.type, label: String(n.label || '').slice(0, 80),
      x: Number(n.x) || 0, y: Number(n.y) || 0,
      config: n.config && typeof n.config === 'object' ? n.config : {},
    };
  });
  const edges = g.edges.map((e) => {
    const def = ids.get(e.from);
    if (!def || !ids.has(e.to)) throw bad('Bağlantı geçersiz node\'a işaret ediyor');
    const port = e.fromPort || 'out';
    if (!def.outputs.includes(port)) throw bad('Geçersiz çıkış portu');
    if (ids.get(e.to).inputs === false) throw bad('Tetikleyicilere giriş bağlanamaz');
    return { id: String(e.id || crypto.randomUUID()), from: e.from, fromPort: port, to: e.to };
  });
  return { nodes, edges };
}

// ---------- Sürümleme ----------
const MAX_VERSIONS = Number(process.env.MAX_VERSIONS || 50);
function addVersion(wfId, name, graph, user, note) {
  const next = (db.prepare('SELECT MAX(version) v FROM workflow_versions WHERE workflow_id=?').get(wfId).v || 0) + 1;
  db.prepare('INSERT INTO workflow_versions(workflow_id,version,name,graph,author_id,author_name,note,created_at) VALUES(?,?,?,?,?,?,?,?)')
    .run(wfId, next, name, typeof graph === 'string' ? graph : JSON.stringify(graph), user.id, user.name, note || null, Date.now());
  db.prepare('DELETE FROM workflow_versions WHERE workflow_id=? AND version<=?').run(wfId, next - MAX_VERSIONS);
  return next;
}
function diffGraphs(a, b) {
  const na = new Map(a.nodes.map((n) => [n.id, n]));
  const nb = new Map(b.nodes.map((n) => [n.id, n]));
  let added = 0; let removed = 0; let changed = 0; let moved = 0;
  for (const [id, n] of nb) {
    const o = na.get(id);
    if (!o) added++;
    else if (o.type !== n.type || o.label !== n.label || JSON.stringify(o.config) !== JSON.stringify(n.config)) changed++;
    else if (o.x !== n.x || o.y !== n.y) moved++;
  }
  for (const id of na.keys()) if (!nb.has(id)) removed++;
  const ek = (e) => `${e.from}|${e.fromPort || 'out'}|${e.to}`;
  const ea = new Set(a.edges.map(ek)); const eb = new Set(b.edges.map(ek));
  let eAdd = 0; let eRem = 0;
  for (const k of eb) if (!ea.has(k)) eAdd++;
  for (const k of ea) if (!eb.has(k)) eRem++;
  const parts = [];
  if (added) parts.push(`+${added} adım`);
  if (removed) parts.push(`−${removed} adım`);
  if (changed) parts.push(`${changed} adım değişti`);
  if (moved) parts.push(`${moved} adım taşındı`);
  if (eAdd) parts.push(`+${eAdd} bağlantı`);
  if (eRem) parts.push(`−${eRem} bağlantı`);
  return parts.join(', ') || 'Değişiklik yok';
}

function row(w, role) {
  let graph = j(w.graph, { nodes: [], edges: [] });
  if (role === 'viewer') graph = maskGraph(graph);
  return { id: w.id, name: w.name, description: w.description, enabled: !!w.enabled, webhook_token: role === 'viewer' ? null : w.webhook_token,
    graph, created_at: w.created_at, updated_at: w.updated_at };
}
const getWf = (id) => {
  const w = db.prepare('SELECT * FROM workflows WHERE id=?').get(id);
  if (!w) throw bad('Bulunamadı', 404);
  return w;
};

// ---------- Giriş ----------
app.get('/health', (req, res) => res.json({ ok: true }));
app.post('/api/login', auth.loginLimiter, wrap(async (req, res) => {
  const { username, password } = req.body || {};
  const u = db.prepare('SELECT * FROM users WHERE username=?').get(String(username || '').toLowerCase().trim());
  const ok = await auth.verifyPassword(password, u && u.password_hash);
  if (!u || !ok || u.disabled) return res.status(401).json({ error: 'Kullanıcı adı veya şifre hatalı' });
  db.prepare('UPDATE users SET last_login=? WHERE id=?').run(Date.now(), u.id);
  res.json({ token: auth.issueToken(u.id), user: auth.pub(u) });
}));

// ---------- Webhook (herkese açık, token korumalı) ----------
app.all('/hook/:id/:token', wrap(async (req, res) => {
  const wf = db.prepare('SELECT * FROM workflows WHERE id=?').get(req.params.id);
  if (!wf || wf.webhook_token !== req.params.token) return res.status(404).json({ error: 'Bulunamadı' });
  if (!wf.enabled) return res.status(409).json({ error: 'Workflow aktif değil' });
  const trig = j(wf.graph).nodes.find((n) => n.type === 'trigger.webhook');
  if (!trig) return res.status(409).json({ error: 'Workflow\'da webhook tetikleyicisi yok' });
  const input = { method: req.method, body: req.body || {}, query: req.query, headers: { 'content-type': req.headers['content-type'], 'user-agent': req.headers['user-agent'] } };
  const p = engine.execute(wf.id, 'webhook', input, trig.id);
  if (req.query.wait === 'true') return res.json(await p);
  p.catch((e) => console.error('[webhook]', e.message));
  res.status(202).json({ accepted: true });
}));

// ---------- Korumalı API ----------
const api = express.Router();
const ed = auth.requireRole('editor');
const adm = auth.requireRole('admin');
api.use(auth.requireAuth);

api.get('/me', (req, res) => res.json(auth.pub(req.user)));
api.post('/me/password', wrap(async (req, res) => {
  const { current, next } = req.body || {};
  if (!(await auth.verifyPassword(current, req.user.password_hash))) throw bad('Mevcut şifre hatalı');
  auth.checkPasswordPolicy(next);
  db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(await auth.hashPassword(next), req.user.id);
  res.json({ ok: true });
}));

// --- Kullanıcı yönetimi (admin) ---
const activeAdmins = () => db.prepare("SELECT COUNT(*) c FROM users WHERE role='admin' AND disabled=0").get().c;
api.get('/users', adm, (req, res) => res.json(db.prepare('SELECT * FROM users ORDER BY id').all().map(auth.pub)));
api.post('/users', adm, wrap(async (req, res) => {
  const b = req.body || {};
  const username = String(b.username || '').toLowerCase().trim();
  if (!/^[a-z0-9._-]{3,32}$/.test(username)) throw bad('Kullanıcı adı 3-32 karakter olmalı (harf, rakam, . _ -)');
  if (!auth.ROLES.includes(b.role)) throw bad('Geçersiz rol');
  auth.checkPasswordPolicy(b.password);
  if (db.prepare('SELECT 1 FROM users WHERE username=?').get(username)) throw bad('Bu kullanıcı adı kullanılıyor', 409);
  const r = db.prepare('INSERT INTO users(username,name,password_hash,role,created_at) VALUES(?,?,?,?,?)')
    .run(username, String(b.name || username).slice(0, 80), await auth.hashPassword(b.password), b.role, Date.now());
  res.status(201).json({ id: Number(r.lastInsertRowid) });
}));
api.put('/users/:id', adm, wrap(async (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
  if (!u) throw bad('Bulunamadı', 404);
  const b = req.body || {};
  const role = b.role === undefined ? u.role : b.role;
  const disabled = b.disabled === undefined ? u.disabled : b.disabled ? 1 : 0;
  if (!auth.ROLES.includes(role)) throw bad('Geçersiz rol');
  if (u.role === 'admin' && !u.disabled && (role !== 'admin' || disabled) && activeAdmins() <= 1) throw bad('Son aktif yönetici değiştirilemez');
  if (u.id === req.user.id && disabled) throw bad('Kendi hesabınızı devre dışı bırakamazsınız');
  let hash = u.password_hash;
  if (b.password) { auth.checkPasswordPolicy(b.password); hash = await auth.hashPassword(b.password); }
  db.prepare('UPDATE users SET name=?, role=?, disabled=?, password_hash=? WHERE id=?')
    .run(String(b.name === undefined ? u.name : b.name).slice(0, 80), role, disabled, hash, u.id);
  res.json({ ok: true });
}));
api.delete('/users/:id', adm, (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
  if (!u) throw bad('Bulunamadı', 404);
  if (u.id === req.user.id) throw bad('Kendi hesabınızı silemezsiniz');
  if (u.role === 'admin' && !u.disabled && activeAdmins() <= 1) throw bad('Son aktif yönetici silinemez');
  db.prepare('DELETE FROM users WHERE id=?').run(u.id);
  res.json({ ok: true });
});

// --- Genel ---
api.get('/node-types', (req, res) => res.json(describeTypes()));
api.get('/stats', (req, res) => {
  const since = Date.now() - 24 * 3600 * 1000;
  const q = (sql, ...a) => db.prepare(sql).get(...a).c;
  res.json({
    workflows: q('SELECT COUNT(*) c FROM workflows'),
    active: q('SELECT COUNT(*) c FROM workflows WHERE enabled=1'),
    runs24h: q('SELECT COUNT(*) c FROM runs WHERE started_at>?', since),
    failed24h: q("SELECT COUNT(*) c FROM runs WHERE started_at>? AND status='failed'", since),
    unread: q('SELECT COUNT(*) c FROM notifications WHERE is_read=0'),
  });
});

// --- Workflow'lar ---
api.get('/workflows', (req, res) => {
  const last = db.prepare('SELECT status, started_at FROM runs WHERE workflow_id=? ORDER BY started_at DESC LIMIT 1');
  res.json(db.prepare('SELECT * FROM workflows ORDER BY updated_at DESC').all().map((w) => {
    const g = j(w.graph, { nodes: [] });
    return { id: w.id, name: w.name, description: w.description, enabled: !!w.enabled, updated_at: w.updated_at, nodeCount: g.nodes.length,
      triggers: [...new Set(g.nodes.filter((n) => n.type.startsWith('trigger.')).map((n) => n.type.split('.')[1]))], lastRun: last.get(w.id) || null };
  }));
});

api.post('/workflows', ed, (req, res) => {
  const b = req.body || {};
  const now = Date.now();
  const id = crypto.randomUUID();
  const graph = b.graph ? validateGraph(b.graph) : { nodes: [{ id: crypto.randomUUID(), type: 'trigger.manual', label: '', x: 80, y: 120, config: {} }], edges: [] };
  const name = String(b.name || 'Yeni Workflow').slice(0, 120);
  db.transaction(() => {
    db.prepare('INSERT INTO workflows(id,name,description,graph,enabled,webhook_token,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
      .run(id, name, String(b.description || '').slice(0, 500), JSON.stringify(graph), 0, crypto.randomBytes(16).toString('hex'), now, now);
    addVersion(id, name, graph, req.user, b.note || (b.graph ? 'İçe aktarıldı' : 'İlk sürüm'));
  })();
  res.status(201).json({ id });
});

api.post('/workflows/:id/duplicate', ed, (req, res) => {
  const w = getWf(req.params.id);
  const id = crypto.randomUUID(); const now = Date.now();
  const name = `${w.name} (kopya)`.slice(0, 120);
  db.transaction(() => {
    db.prepare('INSERT INTO workflows(id,name,description,graph,enabled,webhook_token,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
      .run(id, name, w.description, w.graph, 0, crypto.randomBytes(16).toString('hex'), now, now);
    addVersion(id, name, w.graph, req.user, `"${w.name}" kopyalandı`);
  })();
  res.status(201).json({ id });
});

api.get('/workflows/:id', (req, res) => res.json(row(getWf(req.params.id), req.user.role)));

api.put('/workflows/:id', ed, (req, res) => {
  const w = getWf(req.params.id);
  const b = req.body || {};
  if (b.base_updated_at && Number(b.base_updated_at) !== w.updated_at && !b.force) {
    throw bad('Bu workflow siz düzenlerken başka biri tarafından değiştirildi.', 409);
  }
  const graph = b.graph ? validateGraph(b.graph) : j(w.graph);
  const gs = JSON.stringify(graph);
  const name = String(b.name || w.name).slice(0, 120);
  const enabled = b.enabled === undefined ? w.enabled : b.enabled ? 1 : 0;
  const now = Math.max(Date.now(), w.updated_at + 1);
  const versioned = gs !== w.graph;
  db.transaction(() => {
    db.prepare('UPDATE workflows SET name=?, description=?, graph=?, enabled=?, updated_at=? WHERE id=?')
      .run(name, String(b.description ?? w.description).slice(0, 500), gs, enabled, now, w.id);
    if (versioned) addVersion(w.id, name, gs, req.user, null);
  })();
  scheduler.schedule(db.prepare('SELECT * FROM workflows WHERE id=?').get(w.id));
  res.json({ ok: true, updated_at: now, versioned });
});

api.patch('/workflows/:id', ed, (req, res) => {
  const w = getWf(req.params.id);
  db.prepare('UPDATE workflows SET enabled=? WHERE id=?').run(req.body && req.body.enabled ? 1 : 0, w.id);
  scheduler.schedule(db.prepare('SELECT * FROM workflows WHERE id=?').get(w.id));
  res.json({ ok: true });
});

api.delete('/workflows/:id', ed, (req, res) => {
  scheduler.unschedule(req.params.id);
  db.prepare('DELETE FROM runs WHERE workflow_id=?').run(req.params.id);
  db.prepare('DELETE FROM workflows WHERE id=?').run(req.params.id);
  res.json({ ok: true });
});

api.post('/workflows/:id/run', ed, wrap(async (req, res) => {
  getWf(req.params.id);
  const input = req.body && typeof req.body.input === 'object' && req.body.input ? req.body.input : {};
  res.json(await engine.execute(req.params.id, 'manual', input, null, req.user.name));
}));

// --- Sürüm geçmişi ---
api.get('/workflows/:id/versions', (req, res) => {
  getWf(req.params.id);
  const rows = db.prepare('SELECT * FROM workflow_versions WHERE workflow_id=? ORDER BY version').all(req.params.id);
  const out = rows.map((r, i) => {
    const g = j(r.graph, { nodes: [], edges: [] });
    const prev = i ? j(rows[i - 1].graph, { nodes: [], edges: [] }) : null;
    return { version: r.version, name: r.name, author_name: r.author_name, note: r.note, created_at: r.created_at,
      nodeCount: g.nodes.length, summary: prev ? diffGraphs(prev, g) : 'İlk sürüm' };
  });
  res.json(out.reverse());
});
api.post('/workflows/:id/versions/:v/restore', ed, (req, res) => {
  const w = getWf(req.params.id);
  const v = db.prepare('SELECT * FROM workflow_versions WHERE workflow_id=? AND version=?').get(w.id, Number(req.params.v));
  if (!v) throw bad('Sürüm bulunamadı', 404);
  const graph = validateGraph(j(v.graph));
  const gs = JSON.stringify(graph);
  const now = Math.max(Date.now(), w.updated_at + 1);
  db.transaction(() => {
    db.prepare('UPDATE workflows SET graph=?, updated_at=? WHERE id=?').run(gs, now, w.id);
    if (gs !== w.graph) addVersion(w.id, w.name, gs, req.user, `v${v.version} sürümüne geri yüklendi`);
  })();
  scheduler.schedule(db.prepare('SELECT * FROM workflows WHERE id=?').get(w.id));
  res.json({ ok: true });
});

// --- Çalışmalar, bildirimler, veriler ---
api.get('/runs', (req, res) => {
  const where = []; const args = [];
  if (req.query.workflow_id) { where.push('workflow_id=?'); args.push(req.query.workflow_id); }
  if (req.query.status) { where.push('status=?'); args.push(req.query.status); }
  res.json(db.prepare(`SELECT id,workflow_id,workflow_name,status,trigger,triggered_by,error,started_at,finished_at FROM runs
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY started_at DESC LIMIT ?`).all(...args, Math.min(Number(req.query.limit) || 50, 200)));
});
api.get('/runs/:id', (req, res) => {
  const r = db.prepare('SELECT * FROM runs WHERE id=?').get(req.params.id);
  if (!r) throw bad('Bulunamadı', 404);
  const steps = db.prepare('SELECT * FROM run_steps WHERE run_id=? ORDER BY id').all(r.id).map((s) => ({ ...s, input: j(s.input), output: j(s.output) }));
  res.json({ ...r, input: j(r.input), output: j(r.output), steps });
});
api.get('/notifications', (req, res) => res.json(db.prepare('SELECT * FROM notifications ORDER BY id DESC LIMIT 100').all()));
api.post('/notifications/read-all', ed, (req, res) => { db.prepare('UPDATE notifications SET is_read=1').run(); res.json({ ok: true }); });
api.get('/records', (req, res) => {
  const cols = db.prepare('SELECT collection, COUNT(*) c FROM records GROUP BY collection ORDER BY collection').all();
  const col = req.query.collection || (cols[0] && cols[0].collection);
  const items = col ? db.prepare('SELECT id,data,created_at FROM records WHERE collection=? ORDER BY id DESC LIMIT 200').all(col).map((r) => ({ id: r.id, data: j(r.data, {}), created_at: r.created_at })) : [];
  res.json({ collections: cols, collection: col || null, items });
});

app.use('/api', api);
app.use('/api', (req, res) => res.status(404).json({ error: 'Bulunamadı' }));
app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: '5m' }));

app.use((err, req, res, next) => { // eslint-disable-line
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Geçersiz JSON' });
  if (err.status) return res.status(err.status).json({ error: err.message });
  console.error('[error]', err);
  res.status(500).json({ error: 'Sunucu hatası' });
});

// ---------- Örnek workflow ----------
function seed() {
  if (db.prepare('SELECT COUNT(*) c FROM workflows').get().c) return;
  const id = (s) => `seed-${s}`;
  const graph = {
    nodes: [
      { id: id('t'), type: 'trigger.webhook', label: 'Yeni kullanıcı kaydı', x: 40, y: 150, config: {} },
      { id: id('c'), type: 'logic.condition', label: 'E-posta var mı?', x: 290, y: 150, config: { left: '{{trigger.body.email}}', operator: 'exists', right: '' } },
      { id: id('m'), type: 'action.email', label: 'Hoş geldin e-postası', x: 560, y: 60, config: {} },
      { id: id('d'), type: 'action.db', label: 'Kullanıcıyı kaydet', x: 820, y: 60, config: {} },
      { id: id('n'), type: 'action.notification', label: 'Yönetici bildirimi', x: 1080, y: 60, config: {} },
      { id: id('l'), type: 'action.log', label: 'E-posta eksik', x: 560, y: 260, config: { message: 'E-posta alanı olmayan kayıt: {{trigger.body}}' } },
    ],
    edges: [
      { id: 'e1', from: id('t'), fromPort: 'out', to: id('c') },
      { id: 'e2', from: id('c'), fromPort: 'true', to: id('m') },
      { id: 'e3', from: id('m'), fromPort: 'out', to: id('d') },
      { id: 'e4', from: id('d'), fromPort: 'out', to: id('n') },
      { id: 'e5', from: id('c'), fromPort: 'false', to: id('l') },
    ],
  };
  const now = Date.now(); const wid = crypto.randomUUID();
  const name = 'Örnek: Yeni kullanıcı kaydı';
  db.prepare('INSERT INTO workflows(id,name,description,graph,enabled,webhook_token,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
    .run(wid, name, 'Webhook → Koşul → E-posta → Veritabanı → Bildirim', JSON.stringify(graph), 1, crypto.randomBytes(16).toString('hex'), now, now);
  addVersion(wid, name, graph, SYSTEM, 'Örnek workflow');
}

// v1.0'dan yükseltilen kurulumlar için eksik ilk sürümleri doldur
function backfillVersions() {
  for (const w of db.prepare('SELECT * FROM workflows').all()) {
    if (!db.prepare('SELECT 1 FROM workflow_versions WHERE workflow_id=?').get(w.id)) addVersion(w.id, w.name, w.graph, SYSTEM, 'Mevcut sürüm');
  }
}

function cleanup() {
  const days = Number(process.env.RUN_RETENTION_DAYS || 30);
  const r = db.prepare('DELETE FROM runs WHERE started_at<?').run(Date.now() - days * 86400000);
  if (r.changes) console.log(`[cleanup] ${r.changes} eski çalışma silindi`);
}

async function init() {
  const created = await auth.bootstrap();
  seed();
  backfillVersions();
  return created;
}

const PORT = Number(process.env.PORT || 3000);
if (require.main === module) {
  init().then((created) => {
    scheduler.init();
    cleanup();
    setInterval(cleanup, 6 * 3600 * 1000).unref();
    const server = app.listen(PORT, () => {
      console.log(`FlowForge http://localhost:${PORT}`);
      if (created) console.log(`İlk yönetici oluşturuldu → kullanıcı: ${created.username}  geçici şifre: ${created.password}  (giriş yaptıktan sonra değiştirin)`);
    });
    const stop = () => server.close(() => { db.close(); process.exit(0); });
    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);
  }).catch((e) => { console.error(e); process.exit(1); });
}
module.exports = { app, init };
