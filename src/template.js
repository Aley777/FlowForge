// {{trigger.body.email}} gibi ifadeleri bağlam (context) üzerinden çözer.
const BLOCKED = new Set(['__proto__', 'constructor', 'prototype']);

function get(obj, path) {
  const parts = path.replace(/\[(\d+)\]/g, '.$1').split('.').map((s) => s.trim()).filter(Boolean);
  let cur = obj;
  for (const p of parts) {
    if (cur == null || BLOCKED.has(p)) return undefined;
    if (typeof cur !== 'object' || !Object.prototype.hasOwnProperty.call(cur, p)) return undefined;
    cur = cur[p];
  }
  return cur;
}

function render(v, ctx) {
  if (typeof v === 'string') {
    const whole = v.match(/^\s*\{\{\s*([^{}]+?)\s*\}\}\s*$/);
    if (whole) return get(ctx, whole[1]);
    return v.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_, p) => {
      const x = get(ctx, p);
      if (x == null) return '';
      return typeof x === 'object' ? JSON.stringify(x) : String(x);
    });
  }
  if (Array.isArray(v)) return v.map((x) => render(x, ctx));
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, x] of Object.entries(v)) o[k] = render(x, ctx);
    return o;
  }
  return v;
}

const TR = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', Ç: 'c', Ğ: 'g', İ: 'i', I: 'i', Ö: 'o', Ş: 's', Ü: 'u' };
function slug(s) {
  return String(s || '')
    .replace(/[çğıöşüÇĞİIÖŞÜ]/g, (c) => TR[c])
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

module.exports = { get, render, slug };
