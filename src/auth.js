const crypto = require('crypto');
const { promisify } = require('util');
const db = require('./db');

const scrypt = promisify(crypto.scrypt);
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const TTL = 12 * 3600 * 1000;
const RANK = { viewer: 1, editor: 2, admin: 3 };
const ROLES = Object.keys(RANK);

// ---- Şifre ----
async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(String(pw), salt, 64);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}
const DUMMY = `scrypt$${'00'.repeat(16)}$${'00'.repeat(64)}`;
async function verifyPassword(pw, stored) {
  const [alg, saltHex, keyHex] = String(stored || DUMMY).split('$');
  if (alg !== 'scrypt') return false;
  const key = await scrypt(String(pw || ''), Buffer.from(saltHex, 'hex'), 64);
  const good = Buffer.from(keyHex, 'hex');
  return stored ? crypto.timingSafeEqual(key, good) : false;
}
function checkPasswordPolicy(pw) {
  if (typeof pw !== 'string' || pw.length < 8) throw Object.assign(new Error('Şifre en az 8 karakter olmalı'), { status: 400 });
  if (pw.length > 200) throw Object.assign(new Error('Şifre çok uzun'), { status: 400 });
}

// ---- Oturum token'ı (imzalı, kullanıcı kimliği içerir) ----
const hmac = (s) => crypto.createHmac('sha256', SECRET).update(s).digest('base64url');
function issueToken(userId) {
  const payload = Buffer.from(JSON.stringify({ u: userId, e: Date.now() + TTL })).toString('base64url');
  return `${payload}.${hmac(payload)}`;
}
function verifyToken(t) {
  if (!t || typeof t !== 'string') return null;
  const [payload, sig] = t.split('.');
  if (!payload || !sig) return null;
  const good = hmac(payload);
  if (sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return null;
  try {
    const p = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return p.e > Date.now() ? p : null;
  } catch { return null; }
}

// Her istekte kullanıcı DB'den okunur: rol değişikliği / devre dışı bırakma anında geçerli olur.
function requireAuth(req, res, next) {
  const p = verifyToken((req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
  const user = p && db.prepare('SELECT * FROM users WHERE id=?').get(p.u);
  if (!user || user.disabled) return res.status(401).json({ error: 'Yetkisiz' });
  req.user = user;
  next();
}
const requireRole = (min) => (req, res, next) =>
  RANK[req.user.role] >= RANK[min] ? next() : res.status(403).json({ error: 'Bu işlem için yetkiniz yok' });

// ---- Giriş deneme sınırı ----
const attempts = new Map();
function loginLimiter(req, res, next) {
  const now = Date.now();
  const rec = attempts.get(req.ip);
  if (!rec || rec.reset < now) attempts.set(req.ip, { count: 1, reset: now + 15 * 60 * 1000 });
  else if (++rec.count > 10) return res.status(429).json({ error: 'Çok fazla deneme. 15 dakika sonra tekrar deneyin.' });
  next();
}
setInterval(() => { const n = Date.now(); for (const [k, v] of attempts) if (v.reset < n) attempts.delete(k); }, 600000).unref();

// ---- İlk yönetici ----
async function bootstrap() {
  if (db.prepare('SELECT COUNT(*) c FROM users').get().c) return null;
  const username = (process.env.ADMIN_USERNAME || 'admin').toLowerCase();
  let pw = process.env.ADMIN_PASSWORD;
  let generated = false;
  if (!pw) { pw = crypto.randomBytes(9).toString('base64url'); generated = true; }
  db.prepare('INSERT INTO users(username,name,password_hash,role,created_at) VALUES(?,?,?,?,?)')
    .run(username, 'Yönetici', await hashPassword(pw), 'admin', Date.now());
  return generated ? { username, password: pw } : null;
}

const pub = (u) => ({ id: u.id, username: u.username, name: u.name, role: u.role, disabled: !!u.disabled, created_at: u.created_at, last_login: u.last_login });

module.exports = { ROLES, hashPassword, verifyPassword, checkPasswordPolicy, issueToken, requireAuth, requireRole, loginLimiter, bootstrap, pub };
