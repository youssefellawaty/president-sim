// دورة حياة القرار الرئاسي: إسناد → تنفيذ → أثر حقيقي على المؤشرات → أرشفة.
import { db } from './db.mjs';

const clamp = (v, a = 0, b = 100) => Math.max(a, Math.min(b, v));

export async function assignDecision(worldId, id, { kind, targetId, days }) {
  const d = await db();
  const due = days ? new Date(Date.now() + Number(days) * 86400000).toISOString() : null;
  const r = (await d.query(
    `UPDATE decisions SET assignee_kind=$3, assignee_id=$4, due_at=COALESCE($5::timestamptz, due_at), status='executing'
     WHERE id=$1 AND world_id=$2 RETURNING *`, [id, worldId, kind || null, targetId || null, due])).rows[0];
  return r || null;
}

// تطبيق أثر القرار: بيعدّل مؤشرات الوزارة/المحافظة فعليًا ويسجّل حدث ووثيقة.
async function applyEffect(worldId, dec, d) {
  const cost = Number(dec.cost_egp || 0);
  let effectText = 'تم التنفيذ.';
  if (dec.assignee_kind === 'ministry' && dec.assignee_id) {
    const ms = (await d.query(
      `UPDATE ministry_state SET performance = LEAST(100, performance + 3), satisfaction = LEAST(100, satisfaction + 2),
         spent_egp = COALESCE(spent_egp,0) + $3
       WHERE world_id=$1 AND ministry_id=$2 RETURNING performance, satisfaction`, [worldId, dec.assignee_id, cost])).rows[0];
    if (ms) effectText = `أداء الوزارة بقى ${Math.round(ms.performance)}% والرضا ${Math.round(ms.satisfaction)}%.`;
  } else if (dec.assignee_kind === 'governorate' && dec.assignee_id) {
    const gs = (await d.query(
      `UPDATE governorate_state SET satisfaction = LEAST(100, satisfaction + 3) WHERE world_id=$1 AND governorate_id=$2 RETURNING satisfaction`,
      [worldId, dec.assignee_id])).rows[0];
    if (gs) effectText = `رضا المحافظة بقى ${Math.round(gs.satisfaction)}%.`;
  } else if (cost > 0) {
    await d.query('UPDATE egypt_state SET budget_expense = budget_expense + $2 WHERE world_id=$1', [worldId, cost]);
    effectText = `اتصرف ${Math.round(cost / 1e9)} مليار جنيه من الموازنة.`;
  }
  await d.query(`UPDATE decisions SET status='done', completed_at=now(), effects=$3::jsonb WHERE id=$1 AND world_id=$2`,
    [dec.id, worldId, JSON.stringify({ at: new Date().toISOString(), text: effectText })]);
  await d.query(
    `INSERT INTO events (world_id,occurred_at,category,severity,title_ar,body_ar,place_ar,status,actions,meta,source_kind)
     VALUES ($1,now(),'political','low',$2,$3,'قصر الاتحادية','open','[]'::jsonb,$4,'presidential_order')`,
    [worldId, 'قرار نُفّذ: ' + dec.title_ar, effectText, JSON.stringify({ decision_id: dec.id })]);
  await d.query(`INSERT INTO documents (world_id,title_ar,body_ar,kind,ref_type,ref_id) VALUES ($1,$2,$3,'decision_done','decision',$4)`,
    [worldId, 'محضر تنفيذ: ' + dec.title_ar, effectText, String(dec.id)]);
  await d.query(`INSERT INTO notifications (world_id,level,title_ar,body_ar) VALUES ($1,'info',$2,$3)`,
    [worldId, 'قرار نُفّذ: ' + dec.title_ar, effectText]);
  return effectText;
}

export async function executeDecision(worldId, id) {
  const d = await db();
  const dec = (await d.query('SELECT * FROM decisions WHERE id=$1 AND world_id=$2', [id, worldId])).rows[0];
  if (!dec) return { error: 'not_found' };
  if (dec.status === 'done') return { decision: dec, already: true };
  const effect = await applyEffect(worldId, dec, d);
  const fresh = (await d.query('SELECT * FROM decisions WHERE id=$1', [id])).rows[0];
  return { decision: fresh, effect };
}

// القرارات اللي موعدها جه: تتنفذ لوحدها (بحد أقصى ٥ في الدورة).
export async function applyDueDecisions(worldId) {
  const d = await db();
  const rows = (await d.query(
    `SELECT * FROM decisions WHERE world_id=$1 AND status='executing' AND due_at IS NOT NULL AND due_at <= now() ORDER BY due_at LIMIT 5`,
    [worldId])).rows;
  for (const dec of rows) {
    try { await applyEffect(worldId, dec, d); } catch (e) { console.error('decision effect failed', dec.id, e.message); }
  }
  return { applied: rows.length };
}

export async function listDecisions(worldId, limit = 30) {
  const d = await db();
  return (await d.query(
    `SELECT id, title_ar, description_ar, status, cost_egp, assignee_kind, assignee_id, effects, started_at, due_at, completed_at
     FROM decisions WHERE world_id=$1 ORDER BY CASE status WHEN 'executing' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END, created_at DESC LIMIT $2`,
    [worldId, limit])).rows;
}
