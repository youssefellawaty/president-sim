// الإعلام والرأي العام والشكاوى: كلها مشتقة من حالة اللعبة الفعلية، مفيش أرقام مخترعة.
import { db } from './db.mjs';

const OUTLETS = ['الأهرام الرقمي', 'أخبار اليوم', 'المصري اليوم', 'اليوم السابع', 'الوفد', 'الشروق'];

export async function generateComplaints(worldId) {
  const d = await db();
  const open = (await d.query("SELECT count(*)::int AS n FROM complaints WHERE world_id=$1 AND status='open'", [worldId])).rows[0].n;
  if (open >= 6) return { created: 0 };
  const gov = (await d.query(
    `SELECT g.id, g.name_ar, gs.satisfaction FROM governorates g JOIN governorate_state gs ON gs.governorate_id=g.id AND gs.world_id=$1
     ORDER BY gs.satisfaction ASC LIMIT 3`, [worldId])).rows;
  let created = 0;
  for (const g of gov) {
    if (Number(g.satisfaction) >= 60) continue;
    const text = `شكاوى من ${g.name_ar}: تأخر الخدمات وتراجع الحالة في القطاعات الخدمية (رضا ${Math.round(g.satisfaction)}%).`;
    const dup = (await d.query("SELECT 1 FROM complaints WHERE world_id=$1 AND governorate_id=$2 AND status='open' LIMIT 1", [worldId, g.id])).rows[0];
    if (dup) continue;
    await d.query('INSERT INTO complaints (world_id,governorate_id,kind,text_ar) VALUES ($1,$2,$3,$4)',
      [worldId, g.id, 'services', text]);
    created += 1;
  }
  return { created };
}

// صحافة بتتفاعل مع الأحداث الكبيرة: نبرة الخبر حسب شدته ورضا الشارع.
export async function generateMedia(worldId) {
  const d = await db();
  const ev = (await d.query(
    `SELECT id, title_ar, severity FROM events WHERE world_id=$1 AND occurred_at > now() - interval '6 hours' ORDER BY occurred_at DESC LIMIT 1`,
    [worldId])).rows[0];
  if (!ev) return { created: 0 };
  const seen = (await d.query('SELECT 1 FROM media_posts WHERE world_id=$1 AND event_id=$2 LIMIT 1', [worldId, ev.id])).rows[0];
  if (seen) return { created: 0 };
  const sat = Number((await d.query('SELECT public_satisfaction AS satisfaction FROM egypt_state WHERE world_id=$1', [worldId])).rows[0]?.satisfaction || 50);
  const tone = ev.severity === 'critical' || ev.severity === 'high' ? (sat < 50 ? 'hostile' : 'critical') : sat >= 65 ? 'positive' : 'neutral';
  const outlet = OUTLETS[Math.floor(Math.random() * OUTLETS.length)];
  const clean = String(ev.title_ar).replace(/^(قرار نُفّذ|قرار نفذ|متابعة|اجتماع معتمد|توجيه رئاسي إلى)\s*:\s*/g, '');
  const headline = tone === 'positive' ? `الرئاسة تتحرك: ${clean}` : tone === 'hostile' ? `تساؤلات واسعة: ${clean}` : `متابعة: ${clean}`;
  await d.query('INSERT INTO media_posts (world_id,outlet,tone,headline_ar,body_ar,event_id) VALUES ($1,$2,$3,$4,$5,$6)',
    [worldId, outlet, tone, headline, `تغطية خاصة من ${outlet} — رضا الشارع الحالي ${Math.round(sat)}%.`, ev.id]);
  return { created: 1 };
}

export async function resolveComplaint(worldId, id) {
  const d = await db();
  const c = (await d.query(
    `UPDATE complaints SET status='resolved', resolved_at=now() WHERE id=$1 AND world_id=$2 AND status='open' RETURNING *`,
    [id, worldId])).rows[0];
  if (!c) return null;
  if (c.governorate_id) {
    await d.query('UPDATE governorate_state SET satisfaction = LEAST(100, satisfaction + 2) WHERE world_id=$1 AND governorate_id=$2',
      [worldId, c.governorate_id]);
  }
  await d.query('UPDATE egypt_state SET public_satisfaction = LEAST(100, public_satisfaction + 1) WHERE world_id=$1', [worldId]);
  await d.query(`INSERT INTO notifications (world_id,level,title_ar,body_ar) VALUES ($1,'info',$2,$3)`,
    [worldId, 'شكوى اتحلت', 'اتاخد إجراء بخصوص: ' + c.text_ar.slice(0, 90)]);
  return c;
}

export async function mediaOverview(worldId) {
  const d = await db();
  const posts = (await d.query('SELECT id, outlet, tone, headline_ar, body_ar, created_at FROM media_posts WHERE world_id=$1 ORDER BY created_at DESC LIMIT 12', [worldId])).rows;
  const complaints = (await d.query(
    `SELECT c.id, c.text_ar, c.status, c.created_at, g.name_ar AS governorate FROM complaints c
     LEFT JOIN governorates g ON g.id=c.governorate_id WHERE c.world_id=$1 ORDER BY CASE c.status WHEN 'open' THEN 0 ELSE 1 END, c.created_at DESC LIMIT 12`, [worldId])).rows;
  const st = (await d.query('SELECT public_satisfaction AS satisfaction, stability FROM egypt_state WHERE world_id=$1', [worldId])).rows[0] || {};
  const toneCount = posts.reduce((a, p) => (a[p.tone] = (a[p.tone] || 0) + 1, a), {});
  return { posts, complaints, satisfaction: st.satisfaction, stability: st.stability, tone_counts: toneCount };
}
