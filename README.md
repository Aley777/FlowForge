# ⚡ FlowForge v1.1 — Görsel Workflow Otomasyon Platformu

Kod yazmadan, sürükle-bırak ile otomasyon kurun:
`Yeni kullanıcı (webhook) → Koşul → E-posta → Veritabanı → Slack/Telegram → Bildirim`

## Özellikler
**Editör**
- Node tabanlı görsel editör: sürükle-bırak, bağlantı çizme, kaydırma/yakınlaştırma
- **Geri al / yinele** (Ctrl+Z, Ctrl+Shift+Z, 100 adım), Ctrl+S ile kaydet
- **Sürüm geçmişi**: her kayıtta otomatik sürüm, değişiklik özeti (+2 adım, 1 bağlantı silindi…), yazar, tek tıkla geri yükleme
- **İçe/dışa aktarma** (JSON), workflow kopyalama
- Çakışma koruması: iki kişi aynı workflow'u düzenlerse sonradan kaydeden uyarılır

**Motor**
- Koşul/dallanma (Evet/Hayır), değişken atama, bekleme
- Node'lar: HTTP (API), E-posta (SMTP), Veritabanı, Bildirim, **Slack**, **Telegram**, Log
- Şablonlar: `{{trigger.body.email}}`, `{{nodes.adim_adi.x}}`, `{{vars.x}}`, `{{last}}`
- Adım başına tekrar deneme, "hata olursa devam et", döngü koruması
- Tetikleyiciler: Manuel, Webhook (token'lı URL), Zamanlayıcı (cron + saat dilimi)
- Çalışma geçmişi: her adımın ayarı/çıktısı/hatası/süresi, kimin tetiklediği, hatada otomatik bildirim

**Kullanıcılar ve roller**
| Rol | Yetki |
|---|---|
| Yönetici | Her şey + kullanıcı yönetimi |
| Editör | Workflow oluştur/düzenle/çalıştır/sil/geri yükle |
| İzleyici | Yalnızca görüntüleme. Gizli alanlar ve webhook token'ı maskelenir |

Şifreler scrypt ile saklanır. Rol değişikliği veya devre dışı bırakma anında geçerli olur. Son aktif yönetici silinemez/düşürülemez.

## Hızlı başlangıç
```bash
npm install
cp .env.example .env   # ADMIN_PASSWORD ve SESSION_SECRET'ı düzenleyin
npm start              # http://localhost:3000  (kullanıcı: admin)
npm test               # uçtan uca test (roller, sürümler, node'lar, güvenlik)
```
İlk açılışta `ADMIN_USERNAME`/`ADMIN_PASSWORD` ile yönetici oluşturulur ve bir örnek workflow eklenir. Sonraki kullanıcıları **Kullanıcılar** menüsünden ekleyin. `ADMIN_PASSWORD` yalnızca ilk kurulumda okunur.

**Şifreyi unuttum:** `npm run reset-admin -- admin YeniSifre123` (Docker: `docker compose exec flowforge node scripts/reset-admin.js admin YeniSifre123`)

Webhook'u deneyin (workflow "Aktif" olmalı; URL editörde "🔗 Webhook URL"):
```bash
curl -X POST "https://SITENIZ/hook/<id>/<token>?wait=true" \
  -H "Content-Type: application/json" -d '{"email":"ali@example.com","name":"Ali"}'
```

## Slack ve Telegram
- **Slack**: Slack'te bir *Incoming Webhook* oluşturun, URL'yi `SLACK_WEBHOOK_URL`'e koyun (node alanı boş kalabilir) veya node'a girin.
- **Telegram**: @BotFather ile bot oluşturun, token'ı `TELEGRAM_BOT_TOKEN`'a koyun. Chat ID'yi öğrenmek için bota mesaj atıp `https://api.telegram.org/bot<TOKEN>/getUpdates` adresine bakın.
- Token ve webhook URL'leri "gizli alan"dır: çalışma loglarında `***` görünür, dışa aktarımda dosyaya yazılmaz, İzleyici rolüne gösterilmez. En güvenlisi bunları ortam değişkeni olarak tutmaktır. Not: Editör ve Yönetici rolleri workflow içindeki gizli değerleri görebilir.

## Canlıya alma
```bash
cp .env.example .env && nano .env
docker compose up -d --build
```
Veriler `flowforge-data` volume'unda (SQLite) saklanır, yedek için `/app/data` klasörünü yedekleyin.
**Railway / Render / Fly.io / VPS**: Dockerfile'ı kullanın, `/app/data`'ya **kalıcı disk** bağlayın, ortam değişkenlerini girin. **Tek instance** çalıştırın (zamanlayıcı süreç içinde, SQLite tek yazıcı).

**HTTPS** (Caddy):
```
flowforge.alanadiniz.com {
    reverse_proxy localhost:3000
}
```
Proxy arkasında `TRUST_PROXY=1` ayarlayın.

### v1.0'dan yükseltme
Veritabanı otomatik güncellenir (yeni tablolar eklenir, veri korunur). İlk açılışta yönetici hesabı `ADMIN_USERNAME`/`ADMIN_PASSWORD` ile oluşturulur, mevcut workflow'lara ilk sürüm kaydı eklenir. Eski oturumlar kapanır, yeniden giriş gerekir.

## Üretim kontrol listesi
- [ ] `ADMIN_PASSWORD` ve `SESSION_SECRET` güçlü/rastgele, giriş sonrası şifre değiştirildi
- [ ] HTTPS aktif
- [ ] SMTP girildi (yoksa e-postalar simüle edilir)
- [ ] `/app/data` kalıcı ve yedekleniyor
- [ ] Slack/Telegram token'ları ortam değişkeninde
- [ ] `ALLOW_PRIVATE_HTTP=false`

## Mimari
```
src/server.js     Express API, roller, sürümler, webhook, doğrulama
src/auth.js       scrypt şifre, imzalı oturum, rol kontrolü
src/engine.js     Graph yürütme, şablonlar, retry, loglama (gizli alan maskeleme)
src/nodes.js      Node tipleri (şema + çalıştırıcı) — yeni node için tek yer
src/scheduler.js  node-cron
src/db.js         SQLite şeması + hafif migrasyon
public/           Bağımlılıksız SPA (editör, geçmiş, kullanıcılar…)
scripts/          smoke.js (test), reset-admin.js
```
**Yeni node eklemek**: `NODE_TYPES`'a `label`, `fields`, `outputs`, `run()` ekleyin. Palet ve ayar formu otomatik oluşur. Gizli alanlara `secret: true` verin.

## Bilinen sınırlar
- SQLite tek sunucu içindir. Yatay ölçekleme için PostgreSQL + kuyruk gerekir.
- Dışa aktarımda gizli alanlar temizlenir, içe aktardıktan sonra yeniden girilmelidir.
- Sürümler workflow başına `MAX_VERSIONS` (varsayılan 50) ile sınırlıdır.
- Kullanıcı başına iki adımlı doğrulama (2FA), SSO ve denetim günlüğü sonraki adımlar.
