// Şifreyi unutursanız: node scripts/reset-admin.js <kullanici> <yeni-sifre>
// Docker: docker compose exec flowforge node scripts/reset-admin.js admin YeniSifre123
const db = require('../src/db');
const auth = require('../src/auth');

(async () => {
  const [username = 'admin', pw] = process.argv.slice(2);
  if (!pw) { console.error('Kullanım: node scripts/reset-admin.js <kullanici> <yeni-sifre>'); process.exit(1); }
  auth.checkPasswordPolicy(pw);
  const hash = await auth.hashPassword(pw);
  const u = db.prepare('SELECT id FROM users WHERE username=?').get(username.toLowerCase());
  if (u) db.prepare("UPDATE users SET password_hash=?, role='admin', disabled=0 WHERE id=?").run(hash, u.id);
  else db.prepare('INSERT INTO users(username,name,password_hash,role,created_at) VALUES(?,?,?,?,?)').run(username.toLowerCase(), 'Yönetici', hash, 'admin', Date.now());
  console.log(`"${username}" yönetici olarak ayarlandı.`);
})().catch((e) => { console.error(e.message); process.exit(1); });
