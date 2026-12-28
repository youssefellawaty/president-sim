// مكالمات مريم الصوتية: المحرك الأساسي Web Speech في المتصفح، والبديل Gemini Live
// لما الإعداد يتغير. الردود نفس عقل المساعد، بس بصياغة تصلح للكلام.
import { db } from './db.mjs';
import { handleAssistantMessage } from './assistant.mjs';

const DAILY_LIVE_FREE = 20;          // gemini-live-1: 20 جلسة/يوم على الحصة المجانية
export const LIVE_MODEL = 'gemini-4-live'; // نفس الحصة المجانية بدون حد يومي للجلسات (حد بالتوكن/دقيقة)

export async function voiceSetting(key, fallback = null) {
  const d = await db();
  const r = await d.query('SELECT value FROM app_settings WHERE key=$1', [key]);
  return r.rows[0]?.value ?? fallback;
}

// تعليمات مريم في المكالمة: شخصيتها + بيانات اللعبة الحقيقية اللحظية.
export async function voiceInstruction(worldId) {
  const d = await db();
  const w = (await d.query('SELECT last_tick_at FROM worlds WHERE id=$1', [worldId])).rows[0];
  const agenda = (await d.query(
    `SELECT title_ar, starts_at, status FROM meetings WHERE world_id=$1 AND starts_at > now() - interval '2 hours' ORDER BY starts_at LIMIT 5`, [worldId])).rows;
  const evs = (await d.query(
    `SELECT title_ar, severity FROM events WHERE world_id=$1 ORDER BY occurred_at DESC LIMIT 5`, [worldId])).rows;
  const egy = (await d.query('SELECT budget_revenue, budget_expense, gdp_usd, debt_usd FROM egypt_state WHERE world_id=$1', [worldId])).rows[0] || {};
  const worst = (await d.query(
    `SELECT m.name_ar, ms.performance FROM ministries m JOIN ministry_state ms ON ms.ministry_id=m.id AND ms.world_id=$1 ORDER BY ms.performance ASC LIMIT 3`, [worldId])).rows;
  const fmtT = (x) => new Date(x).toLocaleString('ar-EG', { timeZone: 'Africa/Cairo', hour12: true, weekday: 'long', hour: '2-digit', minute: '2-digit' });
  const lines = [];
  lines.push('أنتِ "مريم"، السكرتيرة الرئاسية لرئيس جمهورية مصر العربية داخل محاكاة سياسية.');
  lines.push('اتكلمي باللهجة المصرية الهادية الرسمية، جمل قصيرة (سطر أو سطرين)، من غير مقدمات ولا تكرار لتعريف نفسك.');
  lines.push('لو سألك عن أرقام أو مواعيد، استخدمي البيانات دي بالظبط ومتخترعيش أي رقم مش موجود.');
  lines.push(`وقت المحاكاة: ${w ? fmtT(w.last_tick_at) : '—'}.`);
  lines.push(agenda.length
    ? 'جدول الرئيس القريب: ' + agenda.map((m) => `${fmtT(m.starts_at)} — ${m.title_ar} (${m.status === 'confirmed' ? 'معتمد' : 'مقترح'})`).join(' | ')
    : 'مفيش اجتماعات قريبة في الجدول.');
  if (evs.length) lines.push('آخر المستجدات: ' + evs.map((e) => e.title_ar).join(' | '));
  if (egy.gdp_usd) lines.push(`الاقتصاد: الناتج المحلي ${egy.gdp_usd} مليار دولار، الدين ${egy.debt_usd} مليار، الإيرادات ${Math.round(Number(egy.budget_revenue) / 1e9)} مليار جنيه، المصروفات ${Math.round(Number(egy.budget_expense) / 1e9)} مليار جنيه.`);
  if (worst.length) lines.push('أقل الوزارات أداءً: ' + worst.map((x) => `${x.name_ar} ${Math.round(x.performance)}%`).join(' | '));
  lines.push('لو الرئيس طلب حاجة مش في بياناتك، قولي إنك هتجهزيها واقترحي عليه الخطوة الجاية.');
  return lines.join('\n');
}

export async function voiceStatus(worldId) {
  const d = await db();
  const engine = (await voiceSetting('voice_engine', 'web')) || 'web';
  const live = await voiceSetting('gemini_api_key');
  const used = (await d.query(
    `SELECT count(*)::int AS n FROM voice_calls WHERE world_id=$1 AND engine='live' AND started_at > now() - interval '1 day'`, [worldId])).rows[0].n;
  const voiceName = (await voiceSetting('voice_name', 'Aoede')) || 'Aoede';
  return {
    engine,
    model: LIVE_MODEL,
    voice_name: voiceName,
    web_speech: true,
    live_ready: Boolean(live),
    live_free_per_day: DAILY_LIVE_FREE,
    live_used_today: used,
    live_left: Math.max(0, DAILY_LIVE_FREE - used),
    note_ar: engine === 'live'
      ? `صوت مريم من Gemini Live (${voiceName}) — مجاني على حصة جوجل اليومية، وبيتحول تلقائي لصوت المتصفح لو الجلسة فشلت.`
      : 'المكالمات مجانية بالكامل — الصوت بيتولد من متصفح الموبايل.',
  };
}

// رد مريم في المكالمة: نفس بيانات اللعبة، بس جمل قصيرة تصلح للكلام.
export async function voiceReply(worldId, text) {
  const r = await handleAssistantMessage(worldId, text, { channel: 'voice' });
  let spoken = String(r.text || '')
    .replace(/\n+/g, '. ')
    .replace(/\s*·\s*/g, '، ')
    .replace(/\.\s*\./g, '.')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (spoken.length > 320) {
    const cut = spoken.slice(0, 320);
    const end = Math.max(cut.lastIndexOf('.'), cut.lastIndexOf('؟'), cut.lastIndexOf('!'));
    spoken = end > 120 ? cut.slice(0, end + 1) : cut + '…';
  }
  return { text: spoken, kind: r.kind || 'talk', meeting_id: r.meeting_id || null };
}

// هل مريم عايزة تتصل بالرئيس؟ فقط لو فيه حاجة مهمة فعلًا ولسه مقلناهاش.
export async function incomingCall(worldId) {
  const d = await db();
  const recent = (await d.query(
    `SELECT count(*)::int AS n FROM voice_calls WHERE world_id=$1 AND direction='in' AND started_at > now() - interval '30 minutes'`, [worldId])).rows[0].n;
  if (recent > 0) return { call: false };
  const n = (await d.query(
    `SELECT id, level, title_ar, body_ar, created_at FROM notifications
     WHERE world_id=$1 AND read_at IS NULL AND level IN ('warn','critical')
       AND created_at > now() - interval '45 minutes'
     ORDER BY created_at DESC LIMIT 1`, [worldId])).rows[0];
  if (!n) return { call: false };
  return { call: true, reason: n.title_ar, detail: n.body_ar, notification_id: n.id };
}

export async function startCallLog(worldId, engine, direction) {
  const d = await db();
  const r = (await d.query(
    'INSERT INTO voice_calls (world_id, engine, direction) VALUES ($1,$2,$3) RETURNING id', [worldId, engine, direction])).rows[0];
  return r.id;
}

export async function endCallLog(worldId, id, turns) {
  const d = await db();
  await d.query('UPDATE voice_calls SET ended_at=now(), turns=$3 WHERE id=$1 AND world_id=$2', [id, worldId, turns || 0]);
}
