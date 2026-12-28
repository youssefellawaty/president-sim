// مريم — السكرتيرة الشخصية لرئيس الجمهورية على تليجرام.
// كل رسالة مربوطة بحدث حقيقي في المحاكاة (event_id)، ولا يوجد نص عشوائي.
import { db } from './db.mjs';
import { getWorld, advance } from './sim/engine.mjs';

const API = (token, method) => `https://api.telegram.org/bot${token}/${method}`;
let cachedToken = null;
// The bot token lives in the server env when present, otherwise in the private settings table
// (never in the client, never in the repo, never in a chat message).
async function botToken() {
  if (process.env.TELEGRAM_BOT_TOKEN) return process.env.TELEGRAM_BOT_TOKEN;
  if (cachedToken !== null) return cachedToken;
  const d = await db();
  const row = (await d.query("SELECT value FROM app_settings WHERE key='telegram_bot_token'")).rows[0];
  cachedToken = (row && row.value) || '';
  return cachedToken;
}
export const isConfigured = async () => Boolean(await botToken());
const BASE_URL = process.env.PUBLIC_BASE_URL || 'https://president-world.vercel.app';

export async function tg(method, payload) {
  const token = await botToken();
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN is not set');
  const r = await fetch(API(token, method), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const j = await r.json();
  if (!j.ok) throw new Error(`telegram ${method}: ${j.description || r.status}`);
  return j.result;
}

export async function safeSend(chatId, text, opts) {
  try { return await send(chatId, text, opts); } catch (e) { console.error('tg send failed:', e.message); return null; }
}

export async function send(chatId, text, { buttons = null, silent = false } = {}) {
  const payload = {
    chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true,
    disable_notification: silent,
  };
  if (buttons) payload.reply_markup = { inline_keyboard: buttons };
  return tg('sendMessage', payload);
}

export async function linkChat(chatId, username, firstName, worldId) {
  const d = await db();
  await d.query(
    `INSERT INTO telegram_links (chat_id, world_id, username, first_name) VALUES ($1,$2,$3,$4)
     ON CONFLICT (chat_id) DO UPDATE SET username=EXCLUDED.username, first_name=EXCLUDED.first_name`,
    [chatId, worldId, username || null, firstName || null],
  );
}

export async function linkedChat(worldId) {
  const d = await db();
  return (await d.query('SELECT * FROM telegram_links WHERE world_id=$1 ORDER BY linked_at LIMIT 1', [worldId])).rows[0] || null;
}

export async function makeLinkCode(worldId) {
  const d = await db();
  const code = String(Math.floor(100000 + Math.random() * 900000));
  await d.query('INSERT INTO telegram_codes (code, world_id) VALUES ($1,$2) ON CONFLICT (code) DO NOTHING', [code, worldId]);
  return code;
}

async function consumeCode(code, worldId) {
  const d = await db();
  const row = (await d.query('SELECT * FROM telegram_codes WHERE code=$1 AND world_id=$2 AND used_at IS NULL', [code, worldId])).rows[0];
  if (!row) return false;
  const age = (Date.now() - new Date(row.created_at).getTime()) / 60000;
  if (age > 60) return false;
  await d.query('UPDATE telegram_codes SET used_at=now() WHERE code=$1', [code]);
  return true;
}

const fmtTime = (iso) => new Date(iso).toLocaleString('ar-EG', { timeZone: 'Africa/Cairo', hour12: true, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const LEVEL = { critical: '🔴 عاجل جدًا', high: '🟠 عاجل', medium: '🟡 مهم', low: '⚪ عادي' };

async function eventText(ev) {
  return `${LEVEL[ev.level] || '⚪'}\n<b>${escapeHtml(ev.title_ar)}</b>\n${escapeHtml(ev.body_ar || '')}\n\n🕐 ${fmtTime(ev.created_at)}${ev.place_ar ? '\n📍 ' + escapeHtml(ev.place_ar) : ''}`;
}
const escapeHtml = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Delivers queued notifications to the linked chat, oldest first. Idempotent: marks delivered.
export async function dispatchNotifications(worldId, limit = 5) {
  if (!(await isConfigured())) return { sent: 0, reason: 'not_configured' };
  const d = await db();
  const chat = await linkedChat(worldId);
  if (!chat) return { sent: 0, reason: 'not_linked' };
  const rows = (await d.query(
    `SELECT n.id, n.level, n.title_ar, n.body_ar, n.created_at, n.event_id, e.place_ar
     FROM notifications n LEFT JOIN events e ON e.id = n.event_id
     WHERE n.world_id=$1 AND n.delivered_telegram_at IS NULL
     ORDER BY n.created_at ASC LIMIT $2`, [worldId, limit])).rows;
  let sent = 0;
  for (const n of rows) {
    const text = await eventText(n);
    const buttons = [];
    if (n.event_id) {
      buttons.push([{ text: '📄 افتح الحدث في اللعبة', url: `${BASE_URL}/?event=${n.event_id}` }]);
      buttons.push([
        { text: '📝 اطلب تقرير', callback_data: `rep:${n.event_id}` },
        { text: '✅ تم الاطلاع', callback_data: `ack:${n.id}` },
      ]);
    }
    try {
      await send(chat.chat_id, text, { buttons });
      await d.query('UPDATE notifications SET delivered_telegram_at=now() WHERE id=$1', [n.id]);
      await d.query(`INSERT INTO telegram_log (world_id,direction,chat_id,text,meta) VALUES ($1,'out',$2,$3,$4)`,
        [worldId, chat.chat_id, n.title_ar, JSON.stringify({ notification_id: n.id, event_id: n.event_id })]);
      sent++;
    } catch (e) {
      console.error('telegram send failed', e.message);
      break;
    }
  }
  return { sent };
}

// Morning digest at 08:00 Cairo time, once per day.
export async function maybeDailyDigest(worldId) {
  if (!(await isConfigured())) return { sent: 0 };
  const d = await db();
  const chat = await linkedChat(worldId);
  if (!chat) return { sent: 0, reason: 'not_linked' };
  const cairo = new Date(new Date().toLocaleString('en-US', { timeZone: 'Africa/Cairo' }));
  const hour = cairo.getHours();
  if (hour < 8 || hour >= 11) return { sent: 0, reason: 'outside_morning_window' };
  const today = cairo.toISOString().slice(0, 10);
  const st = (await d.query('SELECT last_digest_on FROM telegram_state WHERE world_id=$1', [worldId])).rows[0];
  if (st && st.last_digest_on && String(st.last_digest_on).slice(0, 10) >= today) return { sent: 0, reason: 'already_sent' };

  const egy = (await d.query('SELECT * FROM egypt_state WHERE world_id=$1', [worldId])).rows[0];
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const counts = (await d.query(
    `SELECT category, count(*)::int n FROM events WHERE world_id=$1 AND occurred_at >= $2 GROUP BY category`, [worldId, since])).rows;
  const top = (await d.query(
    `SELECT title_ar, severity FROM events WHERE world_id=$1 AND occurred_at >= $2 AND severity IN ('high','critical')
     ORDER BY occurred_at DESC LIMIT 4`, [worldId, since])).rows;
  const catLabel = { emergency: 'طوارئ', social: 'اجتماعي', economic: 'اقتصادي', political: 'سياسي', positive: 'إيجابي', international: 'دولي' };
  const text = [
    '☀️ <b>صباح الخير يا سيادة الرئيس</b>',
    `تقرير آخر ٢٤ ساعة:`,
    counts.map((c) => `• ${catLabel[c.category] || c.category}: ${c.n}`).join('\n') || '• لا أحداث مسجلة',
    top.length ? '\n<b>أهم ما حدث:</b>\n' + top.map((t) => `• ${escapeHtml(t.title_ar)}`).join('\n') : '',
    `\n<b>حالة الدولة:</b> استقرار ${Math.round(egy.stability)}% · رضا الشارع ${Math.round(egy.public_satisfaction)}% · التضخم ${Number(egy.inflation).toFixed(1)}% · الدولار ${Number(egy.fx_egp_usd).toFixed(2)} ج.م`,
    `\nأوامرك؟ اكتب مثلًا: «تقرير المالية»، أو «عايز أقابل وزير الصحة بكرة».`,
  ].filter(Boolean).join('\n');
  await send(chat.chat_id, text, { buttons: [[{ text: '🏛 افتح مكتب الرئيس', url: BASE_URL }]] });
  await d.query(
    `INSERT INTO telegram_state (world_id, last_digest_on) VALUES ($1,$2)
     ON CONFLICT (world_id) DO UPDATE SET last_digest_on=EXCLUDED.last_digest_on`, [worldId, today]);
  await d.query(`INSERT INTO telegram_log (world_id,direction,chat_id,text,meta) VALUES ($1,'out',$2,$3,'{"kind":"digest"}')`, [worldId, chat.chat_id, 'التقرير الصباحي']);
  return { sent: 1 };
}

// --- natural command handling (rule based for now; AI comes later) ---
export async function handlePresidentMessage(worldId, text) {
  const d = await db();
  const t = text.trim();
  const low = t.toLowerCase();

  if (/^(تقرير|التقرير)\b/.test(t) || low.includes('تقرير')) {
    const ministry = (await d.query('SELECT m.name_ar, ms.minister_name, ms.performance, ms.budget_egp, ms.spent_egp, m.kpi_ar FROM ministries m JOIN ministry_state ms ON ms.ministry_id=m.id AND ms.world_id=$1', [worldId])).rows
      .find((m) => t.includes(m.name_ar.replace('وزارة ', '')) || t.includes(m.name_ar));
    if (ministry) {
      return `📄 <b>${escapeHtml(ministry.name_ar)}</b>\nالوزير: ${escapeHtml(ministry.minister_name)}\nالأداء: ${Math.round(ministry.performance)}%\nالميزانية: ${(Number(ministry.budget_egp) / 1e9).toFixed(0)} مليار ج.م\nالمصروف: ${(Number(ministry.spent_egp) / 1e9).toFixed(1)} مليار ج.م\nالمؤشر: ${escapeHtml(ministry.kpi_ar || '—')}`;
    }
    const egy = (await d.query('SELECT * FROM egypt_state WHERE world_id=$1', [worldId])).rows[0];
    return `📊 <b>حالة الدولة</b>\nالناتج: ${(Number(egy.gdp_usd) / 1e9).toFixed(0)} مليار $\nالتضخم: ${Number(egy.inflation).toFixed(1)}%\nالدولار: ${Number(egy.fx_egp_usd).toFixed(2)} ج.م\nالاحتياطي: ${(Number(egy.reserves_usd) / 1e9).toFixed(1)} مليار $\nالبطالة: ${Number(egy.unemployment).toFixed(1)}%\nالاستقرار: ${Math.round(egy.stability)}% · رضا الشارع: ${Math.round(egy.public_satisfaction)}%`;
  }

  if (t.includes('الأحداث') || t.includes('اخر الأحداث') || t.includes('آخر الأحداث')) {
    const rows = (await d.query('SELECT id, title_ar, severity, occurred_at FROM events WHERE world_id=$1 ORDER BY occurred_at DESC LIMIT 5', [worldId])).rows;
    return '🗞 <b>آخر الأحداث</b>\n' + rows.map((r) => `• ${escapeHtml(r.title_ar)} (${fmtTime(r.occurred_at)})`).join('\n');
  }

  if (t.includes('اجتماع') || t.includes('أقابل') || t.includes('اقابل')) {
    return '📝 تحت أمرك يا سيادة الرئيس.\nسأجهّز مقترح موعد وأعرضه عليك للاعتماد قبل ما يتسجل في الجدول.\n(تنفيذ المواعيد يفتح في مرحلة الحياة الرئاسية الجاية — دلوقتي أقدر أجهّز الطلب وأسجله.)';
  }

  return '🎩 تحت أمرك يا سيادة الرئيس.\nأقدر أطلعلك: «تقرير» عام، «تقرير» لأي وزارة، «آخر الأحداث»، أو أجهّز «اجتماع مع …».';
}

async function handleCallback(cq, worldId) {
  const d = await db();
  const chatId = cq.message?.chat?.id;
  const data = String(cq.data || '');
  const linked = await linkedChat(worldId);
  if (!linked || Number(linked.chat_id) !== Number(chatId)) {
    await tg('answerCallbackQuery', { callback_query_id: cq.id, text: 'غير مصرح' }).catch(() => {});
    return { ok: true, denied: true };
  }
  const [action, idStr] = data.split(':');
  const id = Number(idStr);
  if (action === 'ack') {
    await d.query('UPDATE notifications SET read_at=now() WHERE id=$1 AND world_id=$2', [id, worldId]);
    await tg('answerCallbackQuery', { callback_query_id: cq.id, text: 'تم' }).catch(() => {});
    await d.query(`INSERT INTO telegram_log (world_id,direction,chat_id,text,meta) VALUES ($1,'in',$2,$3,$4)`,
      [worldId, chatId, 'تم الاطلاع', JSON.stringify({ callback: data })]);
    return { ok: true, acked: true };
  }
  if (action === 'rep') {
    const ev = (await d.query('SELECT * FROM events WHERE id=$1 AND world_id=$2', [id, worldId])).rows[0];
    await tg('answerCallbackQuery', { callback_query_id: cq.id, text: 'جاري تجهيز التقرير' }).catch(() => {});
    if (!ev) return { ok: true, missing: true };
    const gov = ev.governorate_id ? (await d.query('SELECT g.name_ar, gs.governor_name FROM governorates g LEFT JOIN governorate_state gs ON gs.governorate_id=g.id AND gs.world_id=$2 WHERE g.id=$1', [ev.governorate_id, worldId])).rows[0] : null;
    const text = [
      `📝 <b>تقرير: ${escapeHtml(ev.title_ar)}</b>`,
      escapeHtml(ev.body_ar || ''),
      `التصنيف: ${ev.category} · الأهمية: ${ev.severity}`,
      `الوقت: ${fmtTime(ev.occurred_at)}`,
      gov ? `المحافظة: ${gov.name_ar} · المحافظ: ${gov.governor_name || '—'}` : '',
      'الحالة: مفتوح — في انتظار توجيهاتك.',
    ].filter(Boolean).join('\n');
    await safeSend(chatId, text, { buttons: [[{ text: '📄 افتح الحدث', url: `${BASE_URL}/?event=${ev.id}` }]] });
    await d.query(`INSERT INTO telegram_log (world_id,direction,chat_id,text,meta) VALUES ($1,'out',$2,$3,$4)`,
      [worldId, chatId, 'تقرير حدث ' + ev.id, JSON.stringify({ event_id: ev.id, kind: 'report' })]);
    return { ok: true, reported: true };
  }
  await tg('answerCallbackQuery', { callback_query_id: cq.id, text: 'غير معروف' }).catch(() => {});
  return { ok: true };
}

export async function handleUpdate(update, worldId) {
  if (update.callback_query) return handleCallback(update.callback_query, worldId);
  const msg = update.message || update.edited_message;
  if (!msg || !msg.text) return { ok: true, ignored: true };
  const chatId = msg.chat.id;
  const text = msg.text.trim();
  const d = await db();

  await d.query(`INSERT INTO telegram_log (world_id,direction,chat_id,text,meta) VALUES ($1,'in',$2,$3,$4)`,
    [worldId, chatId, text, JSON.stringify({ from: msg.from?.username || null, message_id: msg.message_id })]);

  const linked = await linkedChat(worldId);
  if (!linked) {
    const m = text.match(/^\/start\s+(\d{6})$/);
    if (m && (await consumeCode(m[1], worldId))) {
      await linkChat(chatId, msg.from?.username, msg.from?.first_name, worldId);
      await safeSend(chatId, '✅ تم الربط يا سيادة الرئيس. أنا مريم، سكرتيرتك الشخصية.\nهبلغك بكل حدث مهم وأبعتلك التقرير الصباحي، وتقدر تسألني في أي وقت.');
      return { ok: true, linked: true };
    }
    await safeSend(chatId, '🔒 هذا البوت خاص بمكتب رئيس الجمهورية.\nللربط: افتح اللعبة ← «ربط تليجرام» ← وابعتلي الكود بالشكل:\n<code>/start 123456</code>');
    return { ok: true, denied: true };
  }

  if (chatId !== Number(linked.chat_id)) {
    await safeSend(chatId, '🔒 هذا الحساب غير مصرح له بإصدار أوامر.');
    return { ok: true, denied: true };
  }

  // Same brain as the in-game assistant: free Arabic, real numbers, real actions.
  let reply;
  try {
    const assistant = await import('./assistant.mjs');
    const r = await assistant.handleAssistantMessage(worldId, text, { channel: 'telegram' });
    reply = r.text;
  } catch (e) {
    reply = await handlePresidentMessage(worldId, text);
  }
  await safeSend(chatId, reply);
  await d.query(`INSERT INTO telegram_log (world_id,direction,chat_id,text,meta) VALUES ($1,'out',$2,$3,'{"kind":"reply"}')`, [worldId, chatId, reply.slice(0, 400)]);
  return { ok: true, replied: true };
}

export async function webhookSecret() {
  if (process.env.TELEGRAM_WEBHOOK_SECRET) return process.env.TELEGRAM_WEBHOOK_SECRET;
  const d = await db();
  const row = (await d.query("SELECT value FROM app_settings WHERE key='telegram_webhook_secret'")).rows[0];
  return (row && row.value) || '';
}

export async function botUsername() {
  if (process.env.TELEGRAM_BOT_USERNAME) return process.env.TELEGRAM_BOT_USERNAME.replace(/^@/, '');
  const d = await db();
  const row = (await d.query("SELECT value FROM app_settings WHERE key='telegram_bot_username'")).rows[0];
  return (row && row.value) || '';
}

export async function setupWebhook() {
  const secret = await webhookSecret();
  const url = `${BASE_URL}/api/telegram/webhook`;
  return tg('setWebhook', { url, secret_token: secret || undefined, allowed_updates: ['message', 'edited_message', 'callback_query'] });
}

export async function telegramStatus(worldId) {
  const d = await db();
  const chat = await linkedChat(worldId);
  const pending = (await d.query('SELECT count(*)::int n FROM notifications WHERE world_id=$1 AND delivered_telegram_at IS NULL', [worldId])).rows[0].n;
  const log = (await d.query('SELECT direction, text, created_at FROM telegram_log WHERE world_id=$1 ORDER BY created_at DESC LIMIT 8', [worldId])).rows;
  return { configured: await isConfigured(), linked: chat ? { chat_id: chat.chat_id, username: chat.username, first_name: chat.first_name, linked_at: chat.linked_at } : null, pending_notifications: pending, recent: log };
}
