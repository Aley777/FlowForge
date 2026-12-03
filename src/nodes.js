const dns = require('dns').promises;
const net = require('net');
const nodemailer = require('nodemailer');
const db = require('./db');

const MAX_DELAY = Number(process.env.MAX_DELAY_SECONDS || 30);

function safeJson(s, fallback) {
  if (s == null || s === '') return fallback;
  if (typeof s !== 'string') return s;
  try { return JSON.parse(s); } catch { return fallback; }
}

// ---- SSRF koruması: özel/yerel ağ adreslerine HTTP isteğini engelle ----
function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const l = ip.toLowerCase();
  if (l.startsWith('::ffff:')) return isPrivateIp(l.slice(7));
  return l === '::1' || l === '::' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80');
}
async function assertPublicUrl(urlStr) {
  let u;
  try { u = new URL(urlStr); } catch { throw new Error(`Geçersiz URL: ${urlStr}`); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Sadece http/https desteklenir');
  if (process.env.ALLOW_PRIVATE_HTTP === 'true') return u;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true });
  if (addrs.some((a) => isPrivateIp(a.address))) {
    throw new Error('Özel/yerel ağ adreslerine istek engellendi (ALLOW_PRIVATE_HTTP=true ile açılabilir)');
  }
  return u;
}

async function postJson(url, body, timeoutSec = 15) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutSec * 1000);
  try {
    return await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'FlowForge/1.1' }, body: JSON.stringify(body), signal: ctrl.signal, redirect: 'manual' });
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('İstek zaman aşımına uğradı');
    throw new Error(`Bağlantı hatası: ${e.cause && e.cause.code ? e.cause.code : e.message}`);
  } finally { clearTimeout(t); }
}

let transport;
function getTransport() {
  if (!process.env.SMTP_HOST) return null;
  if (!transport) {
    const port = Number(process.env.SMTP_PORT || 587);
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
  }
  return transport;
}

function compare(a, op, b) {
  const s = (x) => (x == null ? '' : typeof x === 'object' ? JSON.stringify(x) : String(x));
  switch (op) {
    case 'eq': return s(a) === s(b);
    case 'neq': return s(a) !== s(b);
    case 'gt': return Number(a) > Number(b);
    case 'gte': return Number(a) >= Number(b);
    case 'lt': return Number(a) < Number(b);
    case 'lte': return Number(a) <= Number(b);
    case 'contains': return s(a).toLowerCase().includes(s(b).toLowerCase());
    case 'startsWith': return s(a).startsWith(s(b));
    case 'regex': try { return new RegExp(s(b), 'i').test(s(a)); } catch { throw new Error('Geçersiz regex'); }
    case 'exists': return a !== undefined && a !== null && a !== '';
    case 'empty': return a === undefined || a === null || a === '' || (Array.isArray(a) && !a.length);
    default: throw new Error(`Bilinmeyen operatör: ${op}`);
  }
}

const OPS = [
  ['eq', 'eşittir'], ['neq', 'eşit değildir'], ['contains', 'içerir'], ['startsWith', 'ile başlar'],
  ['gt', '>'], ['gte', '>='], ['lt', '<'], ['lte', '<='], ['regex', 'regex eşleşir'],
  ['exists', 'mevcut'], ['empty', 'boş'],
];

// type: field tipleri -> text | textarea | number | select | json | checkbox
const NODE_TYPES = {
  'trigger.manual': {
    label: 'Manuel Tetikleyici', category: 'Tetikleyici', color: '#16a34a', icon: '▶', inputs: false, outputs: ['out'],
    description: 'Elle veya test verisiyle başlatır.',
    fields: [{ key: 'sample', label: 'Örnek veri (JSON)', type: 'json', default: '{"email":"ali@example.com","name":"Ali"}' }],
    async run({ input, raw }) { return input && Object.keys(input).length ? input : safeJson(raw.sample, {}); },
  },
  'trigger.webhook': {
    label: 'Webhook', category: 'Tetikleyici', color: '#16a34a', icon: '⚡', inputs: false, outputs: ['out'],
    description: 'Dışarıdan POST isteği ile tetiklenir. URL araç çubuğunda.',
    fields: [],
    async run({ input }) { return input; },
  },
  'trigger.schedule': {
    label: 'Zamanlayıcı (Cron)', category: 'Tetikleyici', color: '#16a34a', icon: '⏰', inputs: false, outputs: ['out'],
    description: 'Cron ifadesine göre otomatik çalışır. Workflow "Aktif" olmalı.',
    fields: [
      { key: 'cron', label: 'Cron ifadesi', type: 'text', default: '*/5 * * * *', placeholder: '*/5 * * * *' },
      { key: 'timezone', label: 'Saat dilimi', type: 'text', default: 'Europe/Istanbul' },
    ],
    async run({ input }) { return input; },
  },
  'logic.condition': {
    label: 'Koşul (If/Else)', category: 'Mantık', color: '#d97706', icon: '⑂', outputs: ['true', 'false'],
    description: 'Koşula göre Evet veya Hayır koluna dallanır.',
    fields: [
      { key: 'left', label: 'Sol değer', type: 'text', default: '{{trigger.body.email}}' },
      { key: 'operator', label: 'Operatör', type: 'select', options: OPS, default: 'exists' },
      { key: 'right', label: 'Sağ değer', type: 'text', default: '' },
    ],
    async run({ config }) {
      const result = compare(config.left, config.operator, config.right);
      return { output: { result, left: config.left, operator: config.operator, right: config.right }, port: result ? 'true' : 'false' };
    },
  },
  'logic.set': {
    label: 'Değişken Ata', category: 'Mantık', color: '#d97706', icon: '𝑥', outputs: ['out'],
    description: 'Değerler hesaplayıp sonraki adımlarda {{vars.isim}} ile kullanın.',
    fields: [{ key: 'values', label: 'Değerler (JSON)', type: 'json', default: '{"fullName":"{{trigger.body.name}}"}' }],
    async run({ config, ctx }) {
      const v = config.values && typeof config.values === 'object' ? config.values : {};
      Object.assign(ctx.vars, v);
      return v;
    },
  },
  'logic.delay': {
    label: 'Bekle', category: 'Mantık', color: '#d97706', icon: '⏳', outputs: ['out'],
    description: `Belirtilen saniye kadar bekler (en fazla ${MAX_DELAY} sn).`,
    fields: [{ key: 'seconds', label: 'Saniye', type: 'number', default: 1 }],
    async run({ config, ctx }) {
      const s = Math.min(Math.max(Number(config.seconds) || 0, 0), MAX_DELAY);
      await new Promise((r) => setTimeout(r, s * 1000));
      return { waited: s };
    },
  },
  'action.http': {
    label: 'HTTP İsteği (API)', category: 'Eylem', color: '#2563eb', icon: '🌐', outputs: ['out'],
    description: 'Herhangi bir REST API\'yi çağırır. Yanıt sonraki adımlarda kullanılabilir.',
    fields: [
      { key: 'method', label: 'Metot', type: 'select', options: [['GET', 'GET'], ['POST', 'POST'], ['PUT', 'PUT'], ['PATCH', 'PATCH'], ['DELETE', 'DELETE']], default: 'GET' },
      { key: 'url', label: 'URL', type: 'text', default: 'https://httpbin.org/get', placeholder: 'https://api.ornek.com/v1/...' },
      { key: 'headers', label: 'Başlıklar (JSON, gizli)', type: 'json', default: '{}', secret: true },
      { key: 'body', label: 'Gövde (JSON, opsiyonel)', type: 'json', default: '' },
      { key: 'timeout', label: 'Zaman aşımı (sn)', type: 'number', default: 15 },
      { key: 'failOnError', label: '2xx dışı yanıtta hata ver', type: 'checkbox', default: true },
    ],
    async run({ config }) {
      await assertPublicUrl(config.url);
      const method = config.method || 'GET';
      const headers = { 'user-agent': 'FlowForge/1.0', ...(config.headers && typeof config.headers === 'object' ? config.headers : {}) };
      let body;
      if (config.body != null && config.body !== '' && !['GET', 'HEAD'].includes(method)) {
        body = typeof config.body === 'string' ? config.body : JSON.stringify(config.body);
        if (typeof config.body !== 'string' && !Object.keys(headers).some((h) => h.toLowerCase() === 'content-type')) headers['content-type'] = 'application/json';
      }
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), Math.min(Number(config.timeout) || 15, 60) * 1000);
      try {
        const res = await fetch(config.url, { method, headers, body, signal: ctrl.signal, redirect: 'manual' });
        const text = (await res.text()).slice(0, 1_000_000);
        let parsed = text;
        try { parsed = JSON.parse(text); } catch { /* düz metin */ }
        const out = { status: res.status, ok: res.ok, body: parsed };
        if (!res.ok && config.failOnError) {
          const e = new Error(`HTTP ${res.status} ${res.statusText}`);
          e.output = out;
          throw e;
        }
        return out;
      } catch (e) {
        if (e.name === 'AbortError') throw new Error('İstek zaman aşımına uğradı');
        throw e;
      } finally { clearTimeout(t); }
    },
  },
  'action.email': {
    label: 'E-posta Gönder', category: 'Eylem', color: '#2563eb', icon: '✉', outputs: ['out'],
    description: 'SMTP ile e-posta gönderir. SMTP ayarlı değilse simüle eder (loglar).',
    fields: [
      { key: 'to', label: 'Alıcı', type: 'text', default: '{{trigger.body.email}}' },
      { key: 'subject', label: 'Konu', type: 'text', default: 'Hoş geldiniz {{trigger.body.name}}!' },
      { key: 'body', label: 'İçerik', type: 'textarea', default: 'Merhaba {{trigger.body.name}},\n\nAramıza hoş geldin.' },
      { key: 'from', label: 'Gönderen (opsiyonel)', type: 'text', default: '' },
    ],
    async run({ config }) {
      if (!config.to) throw new Error('Alıcı boş');
      const tr = getTransport();
      if (!tr) return { simulated: true, to: config.to, subject: config.subject, note: 'SMTP_HOST tanımlı değil, e-posta gönderilmedi.' };
      const info = await tr.sendMail({
        from: config.from || process.env.SMTP_FROM || process.env.SMTP_USER,
        to: config.to, subject: config.subject, text: config.body,
      });
      return { simulated: false, messageId: info.messageId, accepted: info.accepted };
    },
  },
  'action.db': {
    label: 'Veritabanı', category: 'Eylem', color: '#2563eb', icon: '🗄', outputs: ['out'],
    description: 'Dahili veritabanına kayıt ekler veya son kayıtları getirir.',
    fields: [
      { key: 'operation', label: 'İşlem', type: 'select', options: [['insert', 'Kayıt ekle'], ['find', 'Son kayıtları getir']], default: 'insert' },
      { key: 'collection', label: 'Koleksiyon', type: 'text', default: 'users' },
      { key: 'data', label: 'Veri (JSON, ekleme için)', type: 'json', default: '{"email":"{{trigger.body.email}}","name":"{{trigger.body.name}}"}' },
      { key: 'limit', label: 'Limit (getirme için)', type: 'number', default: 10 },
    ],
    async run({ config, workflow }) {
      const col = String(config.collection || '').trim();
      if (!/^[\w.-]{1,64}$/.test(col)) throw new Error('Geçersiz koleksiyon adı');
      if (config.operation === 'find') {
        const rows = db.prepare('SELECT id,data,created_at FROM records WHERE collection=? ORDER BY id DESC LIMIT ?')
          .all(col, Math.min(Number(config.limit) || 10, 100));
        return { count: rows.length, items: rows.map((r) => ({ id: r.id, ...safeJson(r.data, {}), created_at: r.created_at })) };
      }
      const data = config.data && typeof config.data === 'object' ? config.data : { value: config.data };
      const r = db.prepare('INSERT INTO records(collection,data,workflow_id,created_at) VALUES(?,?,?,?)')
        .run(col, JSON.stringify(data), workflow.id, Date.now());
      return { id: Number(r.lastInsertRowid), collection: col, data };
    },
  },
  'action.notification': {
    label: 'Bildirim Oluştur', category: 'Eylem', color: '#2563eb', icon: '🔔', outputs: ['out'],
    description: 'Panelde görünen bir bildirim oluşturur.',
    fields: [
      { key: 'title', label: 'Başlık', type: 'text', default: 'Yeni kullanıcı: {{trigger.body.name}}' },
      { key: 'message', label: 'Mesaj', type: 'textarea', default: '{{trigger.body.email}} kayıt oldu.' },
      { key: 'level', label: 'Seviye', type: 'select', options: [['info', 'Bilgi'], ['success', 'Başarılı'], ['warning', 'Uyarı'], ['error', 'Hata']], default: 'info' },
    ],
    async run({ config, workflow }) {
      const r = db.prepare('INSERT INTO notifications(title,message,level,workflow_id,created_at) VALUES(?,?,?,?,?)')
        .run(String(config.title || 'Bildirim'), String(config.message || ''), config.level || 'info', workflow.id, Date.now());
      return { id: Number(r.lastInsertRowid) };
    },
  },
  'action.slack': {
    label: 'Slack Mesajı', category: 'Eylem', color: '#2563eb', icon: '💬', outputs: ['out'],
    description: 'Slack Incoming Webhook ile kanala mesaj gönderir. URL boşsa SLACK_WEBHOOK_URL kullanılır.',
    fields: [
      { key: 'webhookUrl', label: 'Webhook URL (gizli, opsiyonel)', type: 'text', default: '', placeholder: 'https://hooks.slack.com/services/...', secret: true },
      { key: 'text', label: 'Mesaj', type: 'textarea', default: ':tada: Yeni kullanıcı: {{trigger.body.name}} ({{trigger.body.email}})' },
      { key: 'username', label: 'Gönderen adı (opsiyonel)', type: 'text', default: '' },
    ],
    async run({ config }) {
      const url = config.webhookUrl || process.env.SLACK_WEBHOOK_URL;
      if (!url) throw new Error('Slack webhook URL gerekli (node ayarı veya SLACK_WEBHOOK_URL)');
      if (!config.text) throw new Error('Mesaj boş');
      await assertPublicUrl(url);
      const res = await postJson(url, { text: String(config.text).slice(0, 3900), ...(config.username ? { username: config.username } : {}) });
      const txt = (await res.text()).slice(0, 200);
      if (!res.ok) throw new Error(`Slack hatası: HTTP ${res.status} ${txt}`);
      return { ok: true, status: res.status, response: txt };
    },
  },
  'action.telegram': {
    label: 'Telegram Mesajı', category: 'Eylem', color: '#2563eb', icon: '✈', outputs: ['out'],
    description: 'Telegram botu ile mesaj gönderir. Token boşsa TELEGRAM_BOT_TOKEN kullanılır.',
    fields: [
      { key: 'botToken', label: 'Bot token (gizli, opsiyonel)', type: 'text', default: '', placeholder: '123456:ABC-DEF...', secret: true },
      { key: 'chatId', label: 'Chat ID / @kanal', type: 'text', default: '' },
      { key: 'text', label: 'Mesaj', type: 'textarea', default: 'Yeni kullanıcı: {{trigger.body.name}} ({{trigger.body.email}})' },
      { key: 'parseMode', label: 'Biçim', type: 'select', options: [['none', 'Düz metin'], ['HTML', 'HTML'], ['MarkdownV2', 'MarkdownV2']], default: 'none' },
    ],
    async run({ config }) {
      const token = config.botToken || process.env.TELEGRAM_BOT_TOKEN;
      if (!token) throw new Error('Bot token gerekli (node ayarı veya TELEGRAM_BOT_TOKEN)');
      if (!/^\d+:[\w-]+$/.test(token)) throw new Error('Geçersiz bot token biçimi');
      if (!config.chatId) throw new Error('Chat ID boş');
      if (!config.text) throw new Error('Mesaj boş');
      const base = (process.env.TELEGRAM_API_BASE || 'https://api.telegram.org').replace(/\/$/, '');
      const url = `${base}/bot${token}/sendMessage`;
      await assertPublicUrl(url);
      const body = { chat_id: config.chatId, text: String(config.text).slice(0, 4096), disable_web_page_preview: true };
      if (config.parseMode && config.parseMode !== 'none') body.parse_mode = config.parseMode;
      const res = await postJson(url, body);
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) throw new Error(`Telegram hatası: ${json.description || 'HTTP ' + res.status}`);
      return { ok: true, message_id: json.result && json.result.message_id, chat_id: config.chatId };
    },
  },
  'action.log': {
    label: 'Log Yaz', category: 'Eylem', color: '#2563eb', icon: '📝', outputs: ['out'],
    description: 'Çalışma geçmişine mesaj yazar (hata ayıklama için).',
    fields: [{ key: 'message', label: 'Mesaj', type: 'textarea', default: 'Değer: {{last}}' }],
    async run({ config }) { return { message: config.message }; },
  },
};

// Tetikleyici olmayan tüm node'lara eklenen ortak ayarlar
const COMMON_FIELDS = [
  { key: 'retries', label: 'Hata durumunda tekrar deneme', type: 'number', default: 0 },
  { key: 'onError', label: 'Hata olursa', type: 'select', options: [['stop', 'Workflow\'u durdur'], ['continue', 'Devam et']], default: 'stop' },
];

function describeTypes() {
  return Object.entries(NODE_TYPES).map(([type, d]) => ({
    type, label: d.label, category: d.category, color: d.color, icon: d.icon, description: d.description,
    inputs: d.inputs !== false, outputs: d.outputs,
    fields: d.type === 'trigger' || type.startsWith('trigger.') ? d.fields : [...d.fields, ...COMMON_FIELDS],
  }));
}

const secretKeys = (type) => ((NODE_TYPES[type] || { fields: [] }).fields.filter((f) => f.secret).map((f) => f.key));

// Çözümlenmiş ayarlardaki gizli alanları loglamadan önce maskele
function redactConfig(type, cfg) {
  const out = { ...cfg };
  for (const k of secretKeys(type)) if (out[k] !== undefined && out[k] !== '') out[k] = '***';
  return out;
}
// İzleyici rolü / dışa paylaşım için graph'taki gizli alanları maskele
function maskGraph(graph) {
  return {
    ...graph,
    nodes: graph.nodes.map((n) => {
      const keys = secretKeys(n.type);
      if (!keys.length) return n;
      const config = { ...(n.config || {}) };
      for (const k of keys) if (config[k] !== undefined && config[k] !== '' && config[k] !== '{}') config[k] = '••••••';
      return { ...n, config };
    }),
  };
}

module.exports = { NODE_TYPES, COMMON_FIELDS, describeTypes, safeJson, redactConfig, maskGraph };
