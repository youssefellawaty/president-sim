// اختبار شامل على النسخة اللايف: كل نقطة لازم ترد 200 وبالحقول المتوقعة، وبنقيس زمن الاستجابة.
const BASE = process.env.BASE || 'https://president-world.vercel.app';
const KEY = process.env.ACCESS_KEY;
const TICK = process.env.TICK_KEY;

let cookie = '';
const results = [];

async function call(path, { method = 'GET', body, expect = 200, keys = [] } = {}) {
  const t0 = Date.now();
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });
  const ms = Date.now() - t0;
  const setCookie = res.headers.get('set-cookie');
  if (setCookie && setCookie.startsWith('pw=')) cookie = setCookie.split(';')[0];
  let json = null;
  try { json = await res.json(); } catch { /* not json */ }
  const missing = keys.filter((k) => !json || json[k] === undefined);
  const ok = res.status === expect && missing.length === 0;
  results.push({ path, status: res.status, ms, ok, missing: missing.length ? missing : undefined });
  return { ok, json, status: res.status, ms };
}

// 1) القفل
await call('/api/world', { expect: 401 });
await call('/api/gate', { method: 'POST', body: { key: KEY }, expect: 200, keys: ['ok'] });
await call('/api/world', { keys: ['world'] });

// 2) كل الشاشات الأساسية
const screens = [
  ['/api/health', ['ok', 'countries']],
  ['/api/countries', ['countries']],
  ['/api/egypt', []],
  ['/api/events?limit=10', ['events']],
  ['/api/government', ['ministries', 'projects', 'budget']],
  ['/api/institution', ['advisers', 'initiatives', 'documents']],
  ['/api/agenda', ['meetings']],
  ['/api/diplomacy', ['partners', 'tense', 'markets']],
  ['/api/economy', ['sectors']],
  ['/api/security', ['security']],
  ['/api/media', ['posts', 'complaints']],
  ['/api/decisions/list', ['decisions']],
  ['/api/documents', ['documents']],
  ['/api/officials', ['officials']],
  ['/api/voice/status', ['engine', 'note_ar']],
  ['/api/telegram/status', []],
];
for (const [p, keys] of screens) await call(p, { keys });

// 3) محادثة مريم
await call('/api/assistant', { method: 'POST', body: { text: 'إيه جدول النهارده؟' }, keys: ['text'] });
await call('/api/voice/turn', { method: 'POST', body: { text: 'إيه آخر الأخبار؟' }, keys: ['text'] });

// 4) النسخ الاحتياطي
await call(`/api/admin/backup?key=${TICK}`, { keys: [] });

// 5) محرك الوقت
const tick = await call(`/api/tick?key=${TICK}`, { keys: ['ok'] });

const pass = results.filter((r) => r.ok).length;
const slow = results.filter((r) => r.ms > 2500);
console.log(`\nنتيجة: ${pass}/${results.length} نجح`);
for (const r of results) console.log(`${r.ok ? '✅' : '❌'} ${r.path} — ${r.status} · ${r.ms}ms${r.missing ? ' · ناقص: ' + r.missing.join(',') : ''}`);
if (slow.length) console.log('\nبطيء (>2.5s):', slow.map((s) => `${s.path} ${s.ms}ms`).join(' · '));
if (tick.json) console.log('tick:', JSON.stringify(tick.json).slice(0, 160));
process.exit(pass === results.length ? 0 : 1);
