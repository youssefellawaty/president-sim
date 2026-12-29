// PRESIDENT – WORLD SIMULATION :: web server (API + client)
import express from 'express';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, migrate } from './src/db.mjs';
import { advance, getWorld } from './src/sim/engine.mjs';
import * as mariam from './src/telegram.mjs';
import { ACTIONS, actOnEvent } from './src/sim/event-actions.mjs';
import * as assistant from './src/assistant.mjs';
import { aiReady } from './src/ai.mjs';
import * as diplomacy from './src/diplomacy.mjs';
import { seedInstitution, generateInitiatives, decideInitiative } from './src/institution.mjs';
import * as voice from './src/voice.mjs';
import { applyDueDecisions, executeDecision, assignDecision, listDecisions } from './src/decisions.mjs';
import { generateComplaints, generateMedia, resolveComplaint, mediaOverview } from './src/media.mjs';
import { diplomaticAct, countryDiplomacy } from './src/diplomacy.mjs';
import { seedSectors, driftEconomy, economyOverview, securityOverview } from './src/economy.mjs';
import { govHome, createProject, centerDetail, listProjects, govBudget, govIssues, resolveIssue, govOfficials, assignTask, completeTask } from './src/gov/api.mjs';
import { tickGovernorate, setSpeed, openProject } from './src/gov/engine.mjs';
import { listMeetings, decideMeeting } from './src/gov/meetings.mjs';
import { maryAsk, maryHistory } from './src/gov/mary.mjs';

const app = express();
// Schema is idempotent (CREATE TABLE IF NOT EXISTS); run it once per process so new tables exist.
let migrated = null;
app.use((req, res, next) => {
  if (!migrated) migrated = migrate().catch((e) => { migrated = null; console.error('migrate failed', e.message); });
  migrated.then(() => next()).catch(() => next());
});
app.use(express.json({ limit: '256kb' }));

// ── Phase A: access gate ────────────────────────────────────────────────────
// The app lives on a public URL but belongs to one person. A single secret
// (app_settings.access_key) unlocks it once per device; the browser keeps a
// cookie for a year. If no key is set the gate stays open, so the owner can
// never be locked out by a deploy.
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const cookieFor = (key) => sha('pw:' + key);
const FREE_API = ['/api/health', '/api/gate', '/api/telegram/webhook', '/api/tick', '/api/cron/tick', '/api/admin/backup', '/api/admin/backups'];
const FREE_FILE = /(^\/icons\/)|(^\/data\/)|\/(style\.css|app\.js|sw\.js|manifest\.webmanifest|mariam[^/]*\.jpg|vendor\/.*)$/;
let keyCache = { at: 0, val: null };
async function accessKey() {
  if (Date.now() - keyCache.at < 60000) return keyCache.val;
  const d = await db();
  const r = await d.query("SELECT value FROM app_settings WHERE key='access_key'");
  keyCache = { at: Date.now(), val: r.rows[0]?.value || null };
  return keyCache.val;
}
const readCookie = (req, name) => {
  const m = (req.headers.cookie || '').match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
  return m ? decodeURIComponent(m[1]) : null;
};
const gateHits = new Map();
app.use(async (req, res, next) => {
  try {
    const p = req.path;
    if (FREE_API.includes(p) || FREE_FILE.test(p) || p === '/gate.html') return next();
    const key = await accessKey();
    if (!key) return next(); // fail-open
    const want = cookieFor(key);
    const token = req.query.k || req.query.key;
    if (token && String(token).length >= 6 && sha(token) === sha(key)) {
      res.setHeader('Set-Cookie', `pw=${want}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax; Secure`);
      const clean = req.originalUrl.split('?')[0];
      return res.redirect(302, clean || '/');
    }
    if (readCookie(req, 'pw') === want) return next();
    if (p.startsWith('/api/')) {
      return res.status(401).json({ error: 'locked', message_ar: 'الجلسة مقفولة — افتح اللينك ومريم هتدخّلك.' });
    }
    return res.status(401).sendFile(path.resolve('public/gate.html'));
  } catch (e) {
    next();
  }
});

app.post('/api/gate', async (req, res) => {
  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.ip || 'x';
  const now = Date.now();
  const h = gateHits.get(ip) || { n: 0, at: now };
  if (now - h.at > 600000) { h.n = 0; h.at = now; }
  h.n += 1; gateHits.set(ip, h);
  if (h.n > 12) return res.status(429).json({ ok: false, message_ar: 'محاولات كتير — استنى ١٠ دقايق.' });
  const key = await accessKey();
  const given = String((req.body || {}).key || '').trim();
  if (!key) return res.json({ ok: true });
  if (!given || sha(given) !== sha(key)) return res.status(401).json({ ok: false, message_ar: 'كلمة السر غير صحيحة' });
  res.setHeader('Set-Cookie', `pw=${cookieFor(key)}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax; Secure`);
  res.json({ ok: true });
});

// ملفات الواجهة تتحدث فورًا بعد أي نشر (كانت بتتخزن ساعة فتظهر نسخة قديمة على الموبايل).
app.use(express.static(path.resolve('public'), {
  index: 'index.html',
  etag: true,
  setHeaders: (res, filePath) => {
    if (/\.(html|js|css|webmanifest)$/.test(filePath)) res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    else res.setHeader('Cache-Control', 'public, max-age=3600');
  },
}));

const CAIRO = 'Africa/Cairo';
const wrap = (fn) => (req, res) => fn(req, res).catch((e) => {
  console.error(e);
  logError(req, e);
  if (res.headersSent) return;
  res.status(500).json({ error: 'server_error', message_ar: 'حصل خطأ مؤقت — جرّب تاني.' });
});

// Best-effort error journal (never throws, never blocks the response).
async function logError(req, e) {
  try {
    const d = await db();
    await d.query('INSERT INTO error_log (path, method, message, stack) VALUES ($1,$2,$3,$4)',
      [req?.originalUrl?.slice(0, 300) || null, req?.method || null, String(e?.message || e).slice(0, 800), String(e?.stack || '').slice(0, 3000)]);
  } catch (_) { /* ignore */ }
}

async function worldNow() {
  const w = await getWorld();
  const r = await advance(w.id);
  return { world: await getWorld(), advanced: r };
}

app.get('/api/health', wrap(async (req, res) => {
  const d = await db();
  const c = (await d.query('SELECT count(*)::int AS n FROM countries')).rows[0].n;
  res.json({ ok: true, countries: c, engine: 'rules', timezone: CAIRO });
}));

app.get('/api/world', wrap(async (req, res) => {
  const { world, advanced } = await worldNow();
  const d = await db();
  const egy = (await d.query('SELECT * FROM egypt_state WHERE world_id=$1', [world.id])).rows[0];
  const notif = (await d.query(
    `SELECT id, level, title_ar, body_ar, created_at, event_id FROM notifications WHERE world_id=$1 ORDER BY created_at DESC LIMIT 12`, [world.id])).rows;
  const today = (await d.query(
    `SELECT count(*)::int AS n FROM events WHERE world_id=$1 AND occurred_at >= date_trunc('day', now() AT TIME ZONE $2) AT TIME ZONE $2`,
    [world.id, CAIRO])).rows[0].n;
  res.json({
    world: { id: world.id, sim_start_at: world.sim_start_at, last_tick_at: world.last_tick_at, tick_seconds: world.tick_seconds, last_seen_at: world.last_seen_at },
    server_time: new Date().toISOString(),
    cairo_time: new Date().toLocaleString('ar-EG', { timeZone: CAIRO }),
    advanced,
    egypt: egy,
    notifications: notif,
    events_today: today,
  });
}));

app.get('/api/countries', wrap(async (req, res) => {
  const w = await getWorld();
  const d = await db();
  const rows = (await d.query(
    `SELECT c.id, c.iso2, c.iso3, c.name_ar, c.name_en, c.capital_ar, c.capital_en, c.region, c.subregion, c.population, c.area_km2,
            c.gdp_usd, c.gdp_year, c.inflation, c.unemployment, c.currency_code, c.is_un_member, c.is_egypt,
            cs.gov_type, cs.leader_name, cs.leader_title, cs.stability, cs.tension_with_egypt, cs.relation_label, cs.unrest
     FROM countries c LEFT JOIN country_state cs ON cs.country_id = c.id AND cs.world_id = $1
     ORDER BY c.name_ar`, [w.id])).rows;
  res.json({ count: rows.length, countries: rows });
}));

app.get('/api/countries/:id', wrap(async (req, res) => {
  const w = await getWorld();
  const d = await db();
  const c = (await d.query(
    `SELECT c.*, cs.gov_type, cs.leader_name, cs.leader_title, cs.stability, cs.tension_with_egypt, cs.relation_label, cs.unrest, cs.gdp_usd AS sim_gdp
     FROM countries c LEFT JOIN country_state cs ON cs.country_id=c.id AND cs.world_id=$1 WHERE c.id=$2`, [w.id, req.params.id])).rows[0];
  if (!c) return res.status(404).json({ error: 'not found' });
  const events = (await d.query(
    `SELECT id, occurred_at, category, severity, title_ar, body_ar, status FROM events WHERE world_id=$1 AND country_id=$2 ORDER BY occurred_at DESC LIMIT 10`,
    [w.id, req.params.id])).rows;
  res.json({ country: c, events });
}));

app.get('/api/egypt', wrap(async (req, res) => {
  const w = await getWorld();
  const d = await db();
  const egy = (await d.query('SELECT * FROM egypt_state WHERE world_id=$1', [w.id])).rows[0];
  const govs = (await d.query(
    `SELECT g.id, g.name_ar, g.name_en, g.capital_ar, g.area_km2, g.population, gs.governor_name, gs.satisfaction, gs.projects_active, gs.projects_delayed
     FROM governorates g LEFT JOIN governorate_state gs ON gs.governorate_id=g.id AND gs.world_id=$1 ORDER BY g.population DESC NULLS LAST`, [w.id])).rows;
  res.json({ egypt: egy, governorates: govs });
}));

app.get('/api/events', wrap(async (req, res) => {
  const w = await getWorld();
  const d = await db();
  const limit = Math.min(200, Number(req.query.limit) || 40);
  const cat = req.query.category && req.query.category !== 'all' ? req.query.category : null;
  const rows = (await d.query(
    `SELECT e.id, e.occurred_at, e.category, e.severity, e.title_ar, e.body_ar, e.place_ar, e.status, e.country_id, e.governorate_id, c.name_ar AS country_name
     FROM events e LEFT JOIN countries c ON c.id = e.country_id
     WHERE e.world_id=$1 AND ($2::text IS NULL OR e.category=$2)
     ORDER BY e.occurred_at DESC LIMIT $3`, [w.id, cat, limit])).rows;
  res.json({ count: rows.length, events: rows });
}));


app.get('/api/events/:id', wrap(async (req, res) => {
  const w = await getWorld();
  const d = await db();
  const ev = (await d.query(
    `SELECT e.*, c.name_ar AS country_name, g.name_ar AS governorate_name, gs.governor_name
     FROM events e LEFT JOIN countries c ON c.id=e.country_id LEFT JOIN governorates g ON g.id=e.governorate_id
     LEFT JOIN governorate_state gs ON gs.governorate_id=e.governorate_id AND gs.world_id=e.world_id
     WHERE e.id=$1 AND e.world_id=$2`, [Number(req.params.id), w.id])).rows[0];
  if (!ev) return res.status(404).json({ error: 'not found' });
  res.json({ event: ev, actions: ACTIONS });
}));

app.post('/api/events/:id/action', wrap(async (req, res) => {
  const w = await getWorld();
  const r = await actOnEvent(w.id, Number(req.params.id), req.body?.action);
  res.json(r);
}));

app.get('/api/absence-report', wrap(async (req, res) => {
  const w = await getWorld();
  const d = await db();
  const since = w.last_seen_at ? new Date(w.last_seen_at) : null;
  const nowIso = new Date().toISOString();
  const rows = (await d.query(
    `SELECT id, occurred_at, category, severity, title_ar, body_ar, place_ar FROM events
     WHERE world_id=$1 AND ($2::timestamptz IS NULL OR occurred_at > $2) ORDER BY occurred_at DESC LIMIT 200`,
    [w.id, since ? since.toISOString() : null])).rows;
  const byCat = {};
  for (const r of rows) byCat[r.category] = (byCat[r.category] || 0) + 1;
  await d.query('UPDATE worlds SET last_seen_at=$2 WHERE id=$1', [w.id, nowIso]);
  const hoursAway = since ? Math.round((Date.now() - since.getTime()) / 3600000 * 10) / 10 : null;
  res.json({ since: since ? since.toISOString() : null, hours_away: hoursAway, total: rows.length, by_category: byCat, events: rows.slice(0, 60) });
}));


// External scheduler hook (free uptime pinger or Vercel cron): advances the world,
// pushes queued notifications and the morning digest. Guarded by a private key.
app.get('/api/tick', wrap(async (req, res) => {
  const d = await db();
  const row = (await d.query("SELECT value FROM app_settings WHERE key='tick_key'")).rows[0];
  if (!row || req.query.key !== row.value) return res.status(401).json({ ok: false });
  const w = await getWorld();
  const advanced = await advance(w.id);
  let decisions = null;
  try { decisions = await applyDueDecisions(w.id); } catch (e) { console.error('decisions failed', e.message); }
  let economy = null;
  try { await seedSectors(w.id); economy = await driftEconomy(w.id); } catch (e) { console.error('economy failed', e.message); }
  let media = null;
  try { media = { complaints: await generateComplaints(w.id), posts: await generateMedia(w.id) }; } catch (e) { console.error('media failed', e.message); }
  let initiatives = null;
  try { initiatives = await generateInitiatives(w.id); } catch (e) { console.error('initiatives failed', e.message); }
  let backup = null;
  try {
    const last = (await d.query('SELECT created_at FROM backups ORDER BY created_at DESC LIMIT 1')).rows[0];
    if (!last || Date.now() - new Date(last.created_at).getTime() > 20 * 3600000) backup = (await runBackup('auto')).id;
  } catch (e) { console.error('backup failed', e.message); }
  let telegram = null;
  if (await mariam.isConfigured()) {
    telegram = { ...(await mariam.dispatchNotifications(w.id, 8)), digest: await mariam.maybeDailyDigest(w.id) };
  }
  res.json({ ok: true, advanced: advanced.steps, events: advanced.events, telegram, backup, initiatives, decisions, media, economy });
}));

app.get('/api/cron/tick', wrap(async (req, res) => {
  const d = await db();
  const row = (await d.query("SELECT value FROM app_settings WHERE key='tick_key'")).rows[0];
  if (!row || req.query.key !== row.value) return res.status(401).json({ ok: false });
  const w = await getWorld();
  const r = await advance(w.id);
  res.json({ ok: true, cron: true, ...r });
}));

app.post('/api/advance', wrap(async (req, res) => {
  const w = await getWorld();
  const r = await advance(w.id);
  let decisions = null;
  try { decisions = await applyDueDecisions(w.id); } catch (e) { console.error('decisions failed', e.message); }
  let economy = null;
  try { await seedSectors(w.id); economy = await driftEconomy(w.id); } catch (e) { console.error('economy failed', e.message); }
  let media = null;
  try { media = { complaints: await generateComplaints(w.id), posts: await generateMedia(w.id) }; } catch (e) { console.error('media failed', e.message); }
  let initiatives = null;
  try { initiatives = await generateInitiatives(w.id); } catch (e) { console.error('initiatives failed', e.message); }
  let backup = null;
  try {
    const last = (await d.query('SELECT created_at FROM backups ORDER BY created_at DESC LIMIT 1')).rows[0];
    if (!last || Date.now() - new Date(last.created_at).getTime() > 20 * 3600000) backup = (await runBackup('auto')).id;
  } catch (e) { console.error('backup failed', e.message); }
  let telegram = null;
  if (await mariam.isConfigured()) {
    try { telegram = await mariam.dispatchNotifications(w.id); } catch (e) { telegram = { error: e.message }; }
  }
  res.json({ ok: true, ...r, telegram });
}));


app.get('/api/government', wrap(async (req, res) => {
  const w = await getWorld();
  const d = await db();
  const pm = (await d.query(`SELECT name, role_ar, office_ar FROM officials WHERE world_id=$1 AND role_ar='رئيس الوزراء' LIMIT 1`, [w.id])).rows[0] || null;
  const ministries = (await d.query(
    `SELECT m.id, m.name_ar, m.portfolio_ar, m.kpi_ar, m.employees, ms.minister_name, ms.performance, ms.budget_egp, ms.spent_egp, ms.satisfaction
     FROM ministries m JOIN ministry_state ms ON ms.ministry_id=m.id AND ms.world_id=$1
     ORDER BY ms.budget_egp DESC`, [w.id])).rows;
  const egy = (await d.query('SELECT budget_revenue, budget_expense, gdp_usd, debt_usd FROM egypt_state WHERE world_id=$1', [w.id])).rows[0];
  const projects = (await d.query(
    `SELECT p.id, p.name_ar, p.cost_egp, p.spent_egp, p.progress, p.due_at, p.status, m.name_ar AS ministry, g.name_ar AS governorate
     FROM projects p LEFT JOIN ministries m ON m.id=p.ministry_id LEFT JOIN governorates g ON g.id=p.governorate_id
     WHERE p.world_id=$1 ORDER BY p.progress DESC LIMIT 40`, [w.id])).rows;
  res.json({
    pm,
    budget: {
      revenue: egy.budget_revenue, expense: egy.budget_expense, gdp: egy.gdp_usd, debt: egy.debt_usd,
      deficit: Number(egy.budget_expense) - Number(egy.budget_revenue),
    },
    ministries, projects,
  });
}));

// توجيه رئاسي مباشر لوزير: بيتسجل قرار + ذكرى عند الوزير + إشعار.
app.post('/api/ministries/:id/order', wrap(async (req, res) => {
  const w = await getWorld();
  const d = await db();
  const text = String((req.body || {}).text || '').trim();
  if (!text) return res.status(400).json({ error: 'text required' });
  const m = (await d.query(
    `SELECT m.id, m.name_ar, ms.minister_name FROM ministries m JOIN ministry_state ms ON ms.ministry_id=m.id AND ms.world_id=$1 WHERE m.id=$2`,
    [w.id, req.params.id])).rows[0];
  if (!m) return res.status(404).json({ error: 'not_found' });
  await d.query(
    `INSERT INTO decisions (world_id,title_ar,description_ar,cost_egp,status,started_at) VALUES ($1,$2,$3,NULL,'executing',now())`,
    [w.id, `توجيه رئاسي إلى ${m.name_ar}`, text]);
  const off = (await d.query('SELECT id FROM officials WHERE world_id=$1 AND name=$2 LIMIT 1', [w.id, m.minister_name])).rows[0];
  if (off) {
    await d.query('UPDATE officials SET memory = memory || $3::jsonb WHERE id=$1 AND world_id=$2',
      [off.id, w.id, JSON.stringify([{ at: new Date().toISOString(), note: 'توجيه من الرئيس: ' + text }])]);
  }
  await d.query(`INSERT INTO notifications (world_id,level,title_ar,body_ar) VALUES ($1,'info',$2,$3)`,
    [w.id, 'توجيه إلى ' + m.name_ar, text]);
  res.json({ ok: true, ministry: m.name_ar, order: text });
}));

app.get('/api/ministries/:id', wrap(async (req, res) => {
  const w = await getWorld();
  const d = await db();
  const m = (await d.query(
    `SELECT m.*, ms.minister_name, ms.performance, ms.budget_egp, ms.spent_egp, ms.satisfaction, ms.issues
     FROM ministries m JOIN ministry_state ms ON ms.ministry_id=m.id AND ms.world_id=$1 WHERE m.id=$2`, [w.id, req.params.id])).rows[0];
  if (!m) return res.status(404).json({ error: 'not found' });
  const projects = (await d.query('SELECT * FROM projects WHERE world_id=$1 AND ministry_id=$2 ORDER BY progress DESC LIMIT 20', [w.id, req.params.id])).rows;
  const events = (await d.query('SELECT id, occurred_at, title_ar, severity FROM events WHERE world_id=$1 ORDER BY occurred_at DESC LIMIT 10', [w.id])).rows;
  res.json({ ministry: m, projects, events });
}));


// ===== مريم: Telegram secretary =====
app.post('/api/telegram/webhook', wrap(async (req, res) => {
  const secret = await mariam.webhookSecret();
  if (secret && req.get('x-telegram-bot-api-secret-token') !== secret) return res.status(401).json({ ok: false });
  const w = await getWorld();
  res.json(await mariam.handleUpdate(req.body || {}, w.id));
}));

app.get('/api/telegram/status', wrap(async (req, res) => {
  const w = await getWorld();
  res.json(await mariam.telegramStatus(w.id));
}));

app.post('/api/telegram/link-code', wrap(async (req, res) => {
  const w = await getWorld();
  const code = await mariam.makeLinkCode(w.id);
  const bot = (await mariam.botUsername()) || null;
  res.json({ code, bot, instructions: bot ? `افتح تليجرام وابعت للبوت @${bot}: /start ${code}` : `ابعت للبوت: /start ${code}` });
}));

app.post('/api/telegram/setup', wrap(async (req, res) => {
  res.json({ ok: true, result: await mariam.setupWebhook() });
}));

app.get('/api/telegram/dispatch', wrap(async (req, res) => {
  const w = await getWorld();
  await advance(w.id);
  const sent = await mariam.dispatchNotifications(w.id);
  const digest = await mariam.maybeDailyDigest(w.id);
  res.json({ ok: true, ...sent, digest });
}));


// ===== المساعد الرئاسي والشخصيات =====
app.post('/api/assistant', wrap(async (req, res) => {
  const w = await getWorld();
  const text = String(req.body?.text || '').trim();
  if (!text) return res.status(400).json({ error: 'text required' });
  res.json(await assistant.handleAssistantMessage(w.id, text, { channel: 'app' }));
}));

app.get('/api/conversations', wrap(async (req, res) => {
  const w = await getWorld();
  const d = await db();
  const rows = (await d.query(
    `SELECT role, text_ar, created_at FROM conversations WHERE world_id=$1 AND channel='app' ORDER BY created_at DESC LIMIT 30`, [w.id])).rows.reverse();
  res.json({ messages: rows });
}));

app.get('/api/assistant/status', wrap(async (req, res) => {
  res.json({ ai_ready: await aiReady() });
}));

app.get('/api/officials', wrap(async (req, res) => {
  const w = await getWorld();
  res.json({ officials: await assistant.listOfficials(w.id) });
}));

app.get('/api/officials/:id', wrap(async (req, res) => {
  const w = await getWorld();
  const d = await assistant.officialDetail(w.id, Number(req.params.id));
  if (!d) return res.status(404).json({ error: 'not found' });
  res.json(d);
}));

app.post('/api/officials/:id/talk', wrap(async (req, res) => {
  const w = await getWorld();
  const text = String(req.body?.text || '').trim();
  if (!text) return res.status(400).json({ error: 'text required' });
  res.json(await assistant.talkToOfficial(w.id, Number(req.params.id), text));
}));

app.get('/api/agenda', wrap(async (req, res) => {
  const w = await getWorld();
  res.json({ meetings: await assistant.todaysAgenda(w.id) });
}));

app.post('/api/meetings/:id/confirm', wrap(async (req, res) => {
  const w = await getWorld();
  const m = await assistant.confirmMeeting(w.id, Number(req.params.id));
  if (!m) return res.status(404).json({ error: 'not found' });
  res.json({ meeting: m });
}));


// Stores a generated API key without it ever passing through an agent message.
// Guarded by the same private key as /api/tick.
app.post('/api/settings/ai-key', wrap(async (req, res) => {
  const d = await db();
  const row = (await d.query("SELECT value FROM app_settings WHERE key='tick_key'")).rows[0];
  if (!row || req.body?.tick !== row.value) return res.status(401).json({ ok: false });
  const key = String(req.body?.key || '').trim();
  if (!/^[A-Za-z0-9_.-]{20,}$/.test(key)) return res.status(400).json({ ok: false, error: 'bad key shape' });
  await d.query(
    `INSERT INTO app_settings (key,value,updated_at) VALUES ('gemini_api_key',$1,now())
     ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()`, [key]);
  res.json({ ok: true, stored: true, length: key.length });
}));


// ===== الدبلوماسية والاقتصاد العالمي =====
app.get('/api/diplomacy', wrap(async (req, res) => {
  const w = await getWorld();
  res.json(await diplomacy.listDiplomacy(w.id));
}));

app.post('/api/diplomacy/:countryId/propose', wrap(async (req, res) => {
  const w = await getWorld();
  const kind = String(req.body?.kind || 'trade');
  res.json(await diplomacy.proposeAgreement(w.id, req.params.countryId, kind));
}));


// ===== الحياة الرئاسية: زيارات ومناسبات =====
app.post('/api/visits', wrap(async (req, res) => {
  const w = await getWorld();
  const d = await db();
  const { governorate_id, purpose, when } = req.body || {};
  const g = (await d.query('SELECT g.name_ar, gs.governor_name FROM governorates g LEFT JOIN governorate_state gs ON gs.governorate_id=g.id AND gs.world_id=$2 WHERE g.id=$1', [governorate_id, w.id])).rows[0];
  if (!g) return res.status(400).json({ error: 'unknown governorate' });
  const startsAt = when && !Number.isNaN(Date.parse(when)) ? new Date(when) : new Date(Date.now() + 86400000);
  const m = (await d.query(
    `INSERT INTO meetings (world_id,title_ar,with_name_ar,place_ar,starts_at,duration_minutes,status,notes_ar,kind)
     VALUES ($1,$2,$3,$4,$5,180,'proposed',$6,'visit') RETURNING *`,
    [w.id, `زيارة ${g.name_ar}`, g.governor_name || 'محافظ ' + g.name_ar, `محافظة ${g.name_ar}`, startsAt.toISOString(), purpose || null])).rows[0];
  res.json({ meeting: m, governorate: g.name_ar, governor: g.governor_name });
}));

app.post('/api/ceremonies', wrap(async (req, res) => {
  const w = await getWorld();
  const d = await db();
  const kinds = { opening: 'افتتاح مشروع', delegation: 'استقبال وفد', conference: 'مؤتمر صحفي', honor: 'تكريم مواطنين', condolence: 'واجب عزاء', national: 'احتفال وطني' };
  const { kind, place, when } = req.body || {};
  const label = kinds[kind] || kinds.opening;
  const startsAt = when && !Number.isNaN(Date.parse(when)) ? new Date(when) : new Date(Date.now() + 2 * 86400000);
  const m = (await d.query(
    `INSERT INTO meetings (world_id,title_ar,with_name_ar,place_ar,starts_at,duration_minutes,status,notes_ar,kind)
     VALUES ($1,$2,$3,$4,$5,90,'proposed',$6,'ceremony') RETURNING *`,
    [w.id, label, null, place || 'القاهرة', startsAt.toISOString(), null])).rows[0];
  res.json({ meeting: m, kinds });
}));

app.delete('/api/meetings/:id', wrap(async (req, res) => {
  const w = await getWorld();
  const d = await db();
  await d.query('DELETE FROM meetings WHERE id=$1 AND world_id=$2', [Number(req.params.id), w.id]);
  res.json({ ok: true });
}));

app.get('/api/decisions', wrap(async (req, res) => {
  const w = await getWorld();
  const d = await db();
  const rows = (await d.query('SELECT * FROM decisions WHERE world_id=$1 ORDER BY created_at DESC LIMIT 50', [w.id])).rows;
  res.json({ count: rows.length, decisions: rows });
}));

app.post('/api/decisions', wrap(async (req, res) => {
  const w = await getWorld();
  const d = await db();
  const { title_ar, description_ar, cost_egp, duration_days } = req.body || {};
  if (!title_ar) return res.status(400).json({ error: 'title_ar required' });
  const dueAt = duration_days ? new Date(Date.now() + duration_days * 86400000).toISOString() : null;
  const r = (await d.query(
    `INSERT INTO decisions (world_id,title_ar,description_ar,cost_egp,duration_days,status,started_at,due_at)
     VALUES ($1,$2,$3,$4,$5,'executing',now(),$6) RETURNING *`,
    [w.id, title_ar, description_ar || null, cost_egp || null, duration_days || null, dueAt])).rows[0];
  res.json({ decision: r });
}));

// ── Phase A: backups ───────────────────────────────────────────────────────
const BACKUP_TABLES = ['worlds', 'sim_ticks', 'countries', 'country_state', 'egypt_state', 'governorates',
  'governorate_state', 'events', 'notifications', 'decisions', 'world_log', 'ministries', 'ministry_state',
  'officials', 'projects', 'telegram_links', 'character_memory', 'conversations', 'meetings', 'agreements',
  'diplomatic_actions', 'world_markets', 'data_sources'];

async function runBackup(kind = 'auto') {
  const d = await db();
  const out = { created_at: new Date().toISOString(), kind, schema: 1, tables: {} };
  for (const t of BACKUP_TABLES) {
    try {
      const r = await d.query(`SELECT * FROM ${t} ORDER BY 1 DESC LIMIT 5000`);
      out.tables[t] = r.rows;
    } catch (e) {
      out.tables[t] = { error: String(e.message || e) };
    }
  }
  out.settings_keys = (await d.query('SELECT key FROM app_settings ORDER BY key')).rows.map((r) => r.key);
  const payload = JSON.stringify(out);
  const r = await d.query('INSERT INTO backups (kind, bytes, tables, payload) VALUES ($1,$2,$3,$4) RETURNING id, created_at',
    [kind, payload.length, BACKUP_TABLES.length, payload]);
  await d.query('DELETE FROM backups WHERE id NOT IN (SELECT id FROM backups ORDER BY created_at DESC LIMIT 8)');
  await d.query('DELETE FROM error_log WHERE id NOT IN (SELECT id FROM error_log ORDER BY created_at DESC LIMIT 400)');
  return { id: r.rows[0].id, created_at: r.rows[0].created_at, bytes: payload.length, payload };
}

app.get('/api/admin/backup', wrap(async (req, res) => {
  const d = await db();
  const row = (await d.query("SELECT value FROM app_settings WHERE key='tick_key'")).rows[0];
  if (!row || req.query.key !== row.value) return res.status(403).json({ error: 'forbidden' });
  const b = await runBackup('manual');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="president-backup-${b.id}.json"`);
  res.send(b.payload);
}));

app.get('/api/admin/backups', wrap(async (req, res) => {
  const d = await db();
  const row = (await d.query("SELECT value FROM app_settings WHERE key='tick_key'")).rows[0];
  if (!row || req.query.key !== row.value) return res.status(403).json({ error: 'forbidden' });
  const rows = (await d.query('SELECT id, created_at, kind, bytes, tables FROM backups ORDER BY created_at DESC LIMIT 10')).rows;
  const errs = (await d.query('SELECT id, created_at, path, message FROM error_log ORDER BY created_at DESC LIMIT 20')).rows;
  res.json({ backups: rows, errors: errs });
}));

// ── Phase B: presidential institution ──────────────────────────────────────
app.get('/api/institution', wrap(async (req, res) => {
  const w = await getWorld();
  await seedInstitution(w.id);
  const d = await db();
  const staff = (await d.query(
    `SELECT id, name, role_ar, office_ar, role_kind, jsonb_array_length(memory) AS memories
     FROM officials WHERE world_id=$1 AND role_kind IN ('chief_of_staff','adviser','secretariat')
     ORDER BY CASE role_kind WHEN 'chief_of_staff' THEN 0 WHEN 'adviser' THEN 1 ELSE 2 END, id`, [w.id])).rows;
  await generateInitiatives(w.id);
  const initiatives = (await d.query(
    `SELECT id, title_ar, body_ar, kind, source, status, created_at FROM initiatives
     WHERE world_id=$1 ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, created_at DESC LIMIT 12`, [w.id])).rows;
  const documents = (await d.query(
    `SELECT id, title_ar, body_ar, kind, created_at, signed_at FROM documents WHERE world_id=$1 ORDER BY created_at DESC LIMIT 20`, [w.id])).rows;
  const decisions = await listDecisions(w.id, 12);
  res.json({
    chief_of_staff: staff.find((x) => x.role_kind === 'chief_of_staff') || null,
    advisers: staff.filter((x) => x.role_kind === 'adviser'),
    secretariat: staff.filter((x) => x.role_kind === 'secretariat'),
    initiatives, documents, decisions,
  });
}));

app.post('/api/initiatives/:id/act', wrap(async (req, res) => {
  const w = await getWorld();
  const action = (req.body || {}).action;
  if (!['accept', 'dismiss'].includes(action)) return res.status(400).json({ error: 'action must be accept|dismiss' });
  const r = await decideInitiative(w.id, Number(req.params.id), action);
  if (r.error) return res.status(404).json(r);
  res.json(r);
}));

// توقيع الرئيس على وثيقة: بيسجل التوقيع ويثبت الوثيقة.
app.post('/api/documents/:id/sign', wrap(async (req, res) => {
  const w = await getWorld();
  const d = await db();
  const row = (await d.query(
    `UPDATE documents SET signed_at=now(), signed_by='رئيس الجمهورية'
     WHERE id=$1 AND world_id=$2 AND signed_at IS NULL RETURNING *`, [Number(req.params.id), w.id])).rows[0];
  if (!row) return res.status(404).json({ error: 'not_found_or_signed' });
  await d.query(`INSERT INTO notifications (world_id,level,title_ar,body_ar) VALUES ($1,'info',$2,$3)`,
    [w.id, 'تم التوقيع: ' + row.title_ar, 'الوثيقة موقعة ومثبتة في الملفات الرئاسية.']);
  res.json({ document: row });
}));

app.get('/api/diplomacy/:countryId', wrap(async (req, res) => {
  const w = await getWorld();
  res.json(await countryDiplomacy(w.id, req.params.countryId));
}));

app.post('/api/diplomacy/:countryId/act', wrap(async (req, res) => {
  const w = await getWorld();
  const action = (req.body || {}).action;
  try {
    res.json(await diplomaticAct(w.id, req.params.countryId, action));
  } catch (e) {
    res.status(400).json({ error: String(e.message || e) });
  }
}));

app.get('/api/economy', wrap(async (req, res) => {
  const w = await getWorld();
  await seedSectors(w.id);
  res.json(await economyOverview(w.id));
}));

app.get('/api/security', wrap(async (req, res) => {
  const w = await getWorld();
  await seedSectors(w.id);
  res.json(await securityOverview(w.id));
}));

app.get('/api/media', wrap(async (req, res) => {
  const w = await getWorld();
  await generateComplaints(w.id);
  await generateMedia(w.id);
  res.json(await mediaOverview(w.id));
}));

app.post('/api/complaints/:id/resolve', wrap(async (req, res) => {
  const w = await getWorld();
  const c = await resolveComplaint(w.id, Number(req.params.id));
  if (!c) return res.status(404).json({ error: 'not_found' });
  res.json({ complaint: c });
}));

app.get('/api/decisions/list', wrap(async (req, res) => {
  const w = await getWorld();
  res.json({ decisions: await listDecisions(w.id, Number(req.query.limit) || 30) });
}));

app.post('/api/decisions/:id/execute', wrap(async (req, res) => {
  const w = await getWorld();
  const r = await executeDecision(w.id, Number(req.params.id));
  if (r.error) return res.status(404).json(r);
  res.json(r);
}));

app.post('/api/decisions/:id/assign', wrap(async (req, res) => {
  const w = await getWorld();
  const { kind, target_id: targetId, days } = req.body || {};
  const r = await assignDecision(w.id, Number(req.params.id), { kind, targetId, days });
  if (!r) return res.status(404).json({ error: 'not_found' });
  res.json({ decision: r });
}));

app.get('/api/documents', wrap(async (req, res) => {
  const w = await getWorld();
  const d = await db();
  const rows = (await d.query(
    'SELECT id, title_ar, body_ar, kind, created_at, signed_at, signed_by FROM documents WHERE world_id=$1 ORDER BY created_at DESC LIMIT 50', [w.id])).rows;
  res.json({ documents: rows });
}));

// ── مريم بالصوت ────────────────────────────────────────────────────────────
app.get('/api/voice/status', wrap(async (req, res) => {
  const w = await getWorld();
  res.json(await voice.voiceStatus(w.id));
}));

app.get('/api/voice/incoming', wrap(async (req, res) => {
  const w = await getWorld();
  res.json(await voice.incomingCall(w.id));
}));

// توكن مؤقت لمكالمة Live: المتصفح بيكلم جوجل مباشرة، والمفتاح الحقيقي بيفضل على السيرفر.
app.post('/api/voice/token', wrap(async (req, res) => {
  const w = await getWorld();
  const d = await db();
  const row = (await d.query("SELECT value FROM app_settings WHERE key='gemini_api_key'")).rows[0];
  if (!row) return res.status(400).json({ error: 'ai_not_configured' });
  const st = await voice.voiceStatus(w.id);
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/auth_tokens?key=${row.value}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ uses: 1, expireTime: new Date(Date.now() + 30 * 60000).toISOString(), newSessionExpireTime: new Date(Date.now() + 2 * 60000).toISOString() }),
  });
  const j = await r.json();
  if (!r.ok || !j.name) return res.status(502).json({ error: 'token_failed', detail: j });
  res.json({
    token: j.name,
    model: voice.LIVE_MODEL,
    voice: st.voice_name,
    instruction: await voice.voiceInstruction(w.id),
  });
}));

app.post('/api/voice/turn', wrap(async (req, res) => {
  const w = await getWorld();
  const text = String((req.body || {}).text || '').trim();
  if (!text) return res.status(400).json({ error: 'text required' });
  res.json(await voice.voiceReply(w.id, text));
}));

app.post('/api/voice/call', wrap(async (req, res) => {
  const w = await getWorld();
  const { action, engine, direction, call_id: callId, turns } = req.body || {};
  if (action === 'start') {
    const id = await voice.startCallLog(w.id, engine === 'live' ? 'live' : 'web', direction === 'in' ? 'in' : 'out');
    return res.json({ call_id: id });
  }
  if (action === 'end' && callId) {
    await voice.endCallLog(w.id, Number(callId), Number(turns) || 0);
    return res.json({ ok: true });
  }
  res.status(400).json({ error: 'unknown action' });
}));

// ── GOVERNOR: محافظة كفر الشيخ ─────────────────────────────────────────────
app.post('/api/gov/tick', wrap(async (req, res) => {
  const w = await getWorld();
  res.json(await tickGovernorate(w.id));
}));

app.post('/api/gov/speed', wrap(async (req, res) => {
  const w = await getWorld();
  const v = await setSpeed(w.id, (req.body || {}).speed);
  res.json({ speed: v });
}));

app.post('/api/gov/projects/:id/open', wrap(async (req, res) => {
  const w = await getWorld();
  const r = await openProject(w.id, Number(req.params.id));
  if (r.error) return res.status(400).json(r);
  res.json(r);
}));

app.get('/api/gov/home', wrap(async (req, res) => {
  const w = await getWorld();
  res.json(await govHome(w.id));
}));

app.get('/api/gov/centers/:id', wrap(async (req, res) => {
  const w = await getWorld();
  const r = await centerDetail(w.id, req.params.id);
  if (r.error) return res.status(404).json(r);
  res.json(r);
}));

app.get('/api/gov/projects', wrap(async (req, res) => {
  const w = await getWorld();
  res.json({ projects: await listProjects(w.id) });
}));

app.post('/api/gov/projects', wrap(async (req, res) => {
  const w = await getWorld();
  const r = await createProject(w.id, req.body || {});
  if (r.error) return res.status(400).json(r);
  res.json(r);
}));

app.get('/api/gov/meetings', wrap(async (req, res) => {
  const w = await getWorld();
  res.json({ meetings: await listMeetings(w.id) });
}));

app.post('/api/gov/meetings/:id/:action', wrap(async (req, res) => {
  const w = await getWorld();
  const r = await decideMeeting(w.id, Number(req.params.id), req.params.action);
  if (!r) return res.status(404).json({ error: 'not_found' });
  res.json({ meeting: r });
}));

app.post('/api/gov/mary/ask', wrap(async (req, res) => {
  const w = await getWorld();
  const text = String((req.body || {}).text || '').trim();
  if (!text) return res.status(400).json({ error: 'text required' });
  res.json(await maryAsk(w.id, text));
}));

app.get('/api/gov/mary/history', wrap(async (req, res) => {
  const w = await getWorld();
  res.json({ messages: await maryHistory(w.id) });
}));

app.get('/api/gov/officials', wrap(async (req, res) => {
  res.json({ officials: await govOfficials(await (async () => (await getWorld()).id)()) });
}));

app.post('/api/gov/officials/:id/task', wrap(async (req, res) => {
  const text = String((req.body || {}).text || '').trim();
  if (!text) return res.status(400).json({ error: 'text required' });
  const o = await assignTask((await getWorld()).id, Number(req.params.id), text);
  if (!o) return res.status(404).json({ error: 'not_found' });
  res.json({ official: o });
}));

app.post('/api/gov/officials/:id/task/:index/done', wrap(async (req, res) => {
  const o = await completeTask((await getWorld()).id, Number(req.params.id), Number(req.params.index));
  if (!o) return res.status(404).json({ error: 'not_found' });
  res.json({ official: o });
}));

app.get('/api/gov/budget', wrap(async (req, res) => {
  const w = await getWorld();
  res.json(await govBudget(w.id));
}));

app.get('/api/gov/issues', wrap(async (req, res) => {
  const w = await getWorld();
  res.json({ issues: await govIssues(w.id) });
}));

app.post('/api/gov/issues/:id/resolve', wrap(async (req, res) => {
  const w = await getWorld();
  const r = await resolveIssue(w.id, Number(req.params.id));
  if (!r) return res.status(404).json({ error: 'not_found' });
  res.json({ issue: r });
}));

const port = process.env.PORT || 3000;
if (process.env.VERCEL !== '1') {
  app.listen(port, () => console.log(`PRESIDENT listening on :${port}`));
}
export default app;
