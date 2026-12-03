// Uçtan uca duman testi: geçici veritabanıyla sunucuyu açar, API'yi dener.
const os = require('os'), path = require('path'), fs = require('fs'), http = require('http');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-'));
process.env.ADMIN_USERNAME = 'admin';
process.env.ADMIN_PASSWORD = 'test-pass-123';
const { app, init } = require('../src/server');
const assert = require('assert');

(async () => {
  await init();
  const srv = app.listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (token, m, u, b) => {
    const r = await fetch(base + u, { method: m, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, data: await r.json().catch(() => null) };
  };
  const login = async (username, password) => (await call(null, 'POST', '/api/login', { username, password }));

  // ---- Kimlik doğrulama & roller ----
  assert.equal((await call(null, 'GET', '/api/workflows')).status, 401);
  assert.equal((await login('admin', 'yanlis')).status, 401);
  const A = (await login('admin', 'test-pass-123')).data.token;
  assert.equal((await call(A, 'GET', '/api/me')).data.role, 'admin');

  assert.equal((await call(A, 'POST', '/api/users', { username: 'editor1', name: 'Editör', password: 'kisa', role: 'editor' })).status, 400);
  assert.equal((await call(A, 'POST', '/api/users', { username: 'editor1', name: 'Editör', password: 'editor-pass-1', role: 'editor' })).status, 201);
  assert.equal((await call(A, 'POST', '/api/users', { username: 'viewer1', name: 'İzleyici', password: 'viewer-pass-1', role: 'viewer' })).status, 201);
  assert.equal((await call(A, 'POST', '/api/users', { username: 'EDITOR1', name: 'x', password: 'editor-pass-1', role: 'editor' })).status, 409);
  const E = (await login('editor1', 'editor-pass-1')).data.token;
  const V = (await login('viewer1', 'viewer-pass-1')).data.token;
  assert.equal((await call(E, 'GET', '/api/users')).status, 403);
  assert.equal((await call(V, 'POST', '/api/workflows', { name: 'x' })).status, 403);
  assert.equal((await call(V, 'GET', '/api/workflows')).status, 200);

  // Son yönetici korunur
  const me = (await call(A, 'GET', '/api/me')).data;
  assert.equal((await call(A, 'PUT', '/api/users/' + me.id, { role: 'editor' })).status, 400);
  assert.equal((await call(A, 'DELETE', '/api/users/' + me.id)).status, 400);

  // Devre dışı kullanıcı anında kilitlenir
  const users = (await call(A, 'GET', '/api/users')).data;
  const viId = users.find((u) => u.username === 'viewer1').id;
  await call(A, 'PUT', '/api/users/' + viId, { disabled: true });
  assert.equal((await call(V, 'GET', '/api/workflows')).status, 401);
  assert.equal((await login('viewer1', 'viewer-pass-1')).status, 401);
  await call(A, 'PUT', '/api/users/' + viId, { disabled: false });

  // Şifre değiştirme
  assert.equal((await call(E, 'POST', '/api/me/password', { current: 'yanlis', next: 'yeni-sifre-123' })).status, 400);
  assert.equal((await call(E, 'POST', '/api/me/password', { current: 'editor-pass-1', next: 'yeni-sifre-123' })).status, 200);
  assert.equal((await login('editor1', 'editor-pass-1')).status, 401);
  assert.equal((await login('editor1', 'yeni-sifre-123')).status, 200);

  // ---- Örnek workflow & webhook ----
  const list = (await call(A, 'GET', '/api/workflows')).data;
  assert.equal(list.length, 1);
  const wf = (await call(A, 'GET', '/api/workflows/' + list[0].id)).data;
  let r = await fetch(`${base}/hook/${wf.id}/${wf.webhook_token}?wait=true`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'ali@example.com', name: 'Ali' }) });
  let run = await r.json();
  assert.equal(run.status, 'success', JSON.stringify(run));
  let detail = (await call(A, 'GET', '/api/runs/' + run.id)).data;
  assert.deepEqual(detail.steps.map((s) => s.node_label), ['Yeni kullanıcı kaydı', 'E-posta var mı?', 'Hoş geldin e-postası', 'Kullanıcıyı kaydet', 'Yönetici bildirimi']);
  r = await fetch(`${base}/hook/${wf.id}/${wf.webhook_token}?wait=true`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  detail = (await call(A, 'GET', '/api/runs/' + (await r.json()).id)).data;
  assert.equal(detail.steps[2].node_label, 'E-posta eksik');
  assert.equal((await fetch(`${base}/hook/${wf.id}/yanlis`, { method: 'POST' })).status, 404);
  assert.equal((await call(A, 'GET', '/api/records')).data.items[0].data.email, 'ali@example.com');

  // ---- Sürüm geçmişi, çakışma, geri yükleme ----
  let vers = (await call(A, 'GET', `/api/workflows/${wf.id}/versions`)).data;
  assert.equal(vers.length, 1);
  const g1 = JSON.parse(JSON.stringify(wf.graph));
  g1.nodes.push({ id: 'extra', type: 'action.log', label: 'Ek', x: 0, y: 0, config: { message: 'x' } });
  g1.edges.push({ id: 'ex', from: 'seed-n', fromPort: 'out', to: 'extra' });
  let put = await call(E, 'PUT', '/api/workflows/' + wf.id, { name: wf.name, graph: g1, base_updated_at: wf.updated_at });
  assert.equal(put.status, 200);
  assert.equal(put.data.versioned, true);
  // Eski base ile kayıt -> çakışma
  assert.equal((await call(A, 'PUT', '/api/workflows/' + wf.id, { graph: g1, base_updated_at: wf.updated_at })).status, 409);
  assert.equal((await call(A, 'PUT', '/api/workflows/' + wf.id, { graph: g1, base_updated_at: wf.updated_at, force: true })).status, 200);
  // Aynı graph tekrar kaydedilirse yeni sürüm oluşmaz
  assert.equal((await call(A, 'PUT', '/api/workflows/' + wf.id, { graph: g1 })).data.versioned, false);
  vers = (await call(A, 'GET', `/api/workflows/${wf.id}/versions`)).data;
  assert.equal(vers.length, 2);
  assert.match(vers[0].summary, /\+1 adım/);
  assert.equal(vers[0].author_name, 'Editör');
  assert.equal((await call(V, 'POST', `/api/workflows/${wf.id}/versions/1/restore`)).status, 403);
  assert.equal((await call(E, 'POST', `/api/workflows/${wf.id}/versions/1/restore`)).status, 200);
  const restored = (await call(A, 'GET', '/api/workflows/' + wf.id)).data;
  assert.equal(restored.graph.nodes.length, 6);
  vers = (await call(A, 'GET', `/api/workflows/${wf.id}/versions`)).data;
  assert.equal(vers.length, 3);
  assert.match(vers[0].note, /v1/);

  // ---- Kopyalama, içe aktarma ----
  const dup = (await call(E, 'POST', `/api/workflows/${wf.id}/duplicate`)).data.id;
  const dupWf = (await call(A, 'GET', '/api/workflows/' + dup)).data;
  assert.match(dupWf.name, /kopya/);
  assert.notEqual(dupWf.webhook_token, wf.webhook_token);
  assert.equal(dupWf.enabled, false);
  const imp = await call(E, 'POST', '/api/workflows', { name: 'İçe aktarılan', graph: wf.graph });
  assert.equal(imp.status, 201);
  assert.equal((await call(E, 'POST', '/api/workflows', { name: 'Bozuk', graph: { nodes: [{ id: 'a', type: 'yok.tip' }], edges: [] } })).status, 400);

  // ---- SSRF ----
  const mk = (nodes, edges) => ({ nodes: [{ id: 'a', type: 'trigger.manual', x: 0, y: 0, config: {} }, ...nodes], edges });
  const id2 = (await call(E, 'POST', '/api/workflows', { name: 'Hata', graph: mk([{ id: 'b', type: 'action.http', label: 'Yerel', x: 0, y: 0, config: { url: 'http://127.0.0.1:1/' } }], [{ from: 'a', to: 'b' }]) })).data.id;
  run = (await call(E, 'POST', `/api/workflows/${id2}/run`, { input: {} })).data;
  assert.equal(run.status, 'failed'); assert.match(run.error, /engellendi/);
  assert.equal((await call(E, 'PUT', `/api/workflows/${id2}`, { graph: { nodes: [{ id: 'z', type: 'trigger.schedule', config: { cron: 'bozuk' } }], edges: [] } })).status, 400);

  // ---- Slack & Telegram (sahte sunucu) + gizli alan koruması ----
  const got = [];
  const mock = http.createServer((q, s) => {
    let b = ''; q.on('data', (c) => (b += c)); q.on('end', () => {
      got.push({ url: q.url, body: JSON.parse(b || '{}') });
      s.setHeader('content-type', 'application/json');
      s.end(q.url.includes('/bot') ? JSON.stringify({ ok: true, result: { message_id: 77 } }) : '"ok"');
    });
  }).listen(0);
  const mport = mock.address().port;
  process.env.ALLOW_PRIVATE_HTTP = 'true';
  process.env.TELEGRAM_API_BASE = `http://127.0.0.1:${mport}`;
  const TOKEN = '123456:SECRETTOKEN-abc';
  const SLACKURL = `http://127.0.0.1:${mport}/services/T000/B000/XXXSECRET`;
  const gm = mk([
    { id: 's', type: 'action.slack', label: 'Slack', x: 0, y: 0, config: { webhookUrl: SLACKURL, text: 'Merhaba {{trigger.name}}' } },
    { id: 't', type: 'action.telegram', label: 'Telegram', x: 0, y: 0, config: { botToken: TOKEN, chatId: '42', text: 'Selam {{trigger.name}}', parseMode: 'none' } },
  ], [{ from: 'a', to: 's' }, { from: 's', to: 't' }]);
  const id3 = (await call(E, 'POST', '/api/workflows', { name: 'Mesajlaşma', graph: gm })).data.id;
  run = (await call(E, 'POST', `/api/workflows/${id3}/run`, { input: { name: 'Ayşe' } })).data;
  assert.equal(run.status, 'success', JSON.stringify(run));
  assert.equal(got[0].body.text, 'Merhaba Ayşe');
  assert.ok(got[1].url.includes('/bot' + TOKEN + '/sendMessage'));
  assert.equal(got[1].body.chat_id, '42'); assert.equal(got[1].body.text, 'Selam Ayşe');
  detail = (await call(A, 'GET', '/api/runs/' + run.id)).data;
  assert.equal(detail.triggered_by, 'Editör');
  const dump = JSON.stringify(detail);
  assert.ok(!dump.includes('SECRETTOKEN') && !dump.includes('XXXSECRET'), 'Gizli değerler run loguna sızdı');
  // İzleyici gizli alanları göremez, editör görür
  const vw = (await call(V, 'GET', '/api/workflows/' + id3)).data;
  assert.ok(!JSON.stringify(vw).includes('SECRETTOKEN') && vw.webhook_token === null);
  assert.ok(JSON.stringify((await call(E, 'GET', '/api/workflows/' + id3)).data).includes('SECRETTOKEN'));
  // Hatalı Telegram yanıtı
  process.env.ALLOW_PRIVATE_HTTP = 'false';
  run = (await call(E, 'POST', `/api/workflows/${id3}/run`, { input: {} })).data;
  assert.equal(run.status, 'failed');
  mock.close();

  // ---- Mantık: değişken + koşul ----
  const g2 = mk([
    { id: 'b', type: 'logic.set', label: 'Hesap', x: 0, y: 0, config: { values: '{"x":"{{trigger.n}}"}' } },
    { id: 'c', type: 'logic.condition', x: 0, y: 0, config: { left: '{{vars.x}}', operator: 'gt', right: '3' } },
    { id: 'd', type: 'action.log', label: 'Büyük', x: 0, y: 0, config: { message: 'x={{vars.x}}' } },
  ], [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', fromPort: 'true', to: 'd' }]);
  g2.nodes[0].config = { sample: '{"n":5}' };
  const id4 = (await call(E, 'POST', '/api/workflows', { name: 'Mantık', graph: g2 })).data.id;
  run = (await call(E, 'POST', `/api/workflows/${id4}/run`, { input: {} })).data;
  assert.equal((await call(A, 'GET', '/api/runs/' + run.id)).data.output.message, 'x=5');

  console.log('Tüm testler geçti ✔');
  srv.close(); process.exit(0);
})().catch((e) => { console.error('TEST HATASI:', e); process.exit(1); });
