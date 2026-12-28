// Presidential actions on an event: each one is recorded and produces follow-up state,
// so an order from the president is never just a message.
import { db } from '../db.mjs';

export const ACTIONS = [
  { id: 'urgent_report', label_ar: 'طلب تقرير عاجل', text_ar: 'طلب السيد الرئيس تقريرًا عاجلًا عن الحدث.' },
  { id: 'direct_ministry', label_ar: 'توجيه الوزارة المختصة', text_ar: 'وجّه السيد الرئيس الوزارة المختصة بمتابعة الموقف ورفع تقرير.' },
  { id: 'visit_site', label_ar: 'زيارة الموقع', text_ar: 'أمر السيد الرئيس بترتيب زيارة ميدانية للموقع.' },
  { id: 'statement', label_ar: 'إصدار بيان رسمي', text_ar: 'أصدر السيد الرئيس توجيهًا بإعداد بيان رسمي.' },
];

const CATEGORY_MINISTRY = {
  emergency: 'interior', social: 'social', economic: 'finance', political: 'localdev', international: 'foreign', positive: 'localdev',
};

export async function actOnEvent(worldId, eventId, actionId) {
  const d = await db();
  const wid = Number(worldId);
  const eid = Number(eventId);
  const ev = (await d.query('SELECT * FROM events WHERE id=$1 AND world_id=$2', [eid, wid])).rows[0];
  if (!ev) throw new Error('event not found');
  const action = ACTIONS.find((a) => a.id === actionId);
  if (!action) throw new Error('unknown action');

  const ministry = CATEGORY_MINISTRY[ev.category] || 'localdev';
  await d.query(
    `INSERT INTO decisions (world_id,title_ar,description_ar,body_ar,cost_egp,duration_days,status,started_at,due_at)
     VALUES ($1,$2,$3,$4,0,$5,'executing',now(),$6)`,
    [wid, `${action.label_ar}: ${ev.title_ar}`, action.text_ar, ev.body_ar || null, 2,
      new Date(Date.now() + 2 * 86400000).toISOString()],
  );
  const follow = `تنفيذ توجيه رئاسي (${action.label_ar}) بخصوص: ${ev.title_ar}. الجهة المختصة تتابع وترفع تقريرًا خلال ٤٨ ساعة.`;
  const ins = (await d.query(
    `INSERT INTO events (world_id,occurred_at,category,severity,title_ar,body_ar,place_ar,country_id,governorate_id,status,actions,meta,source_kind)
     VALUES ($1,now(),$2,'low',$3,$4,$5,$6,$7,'open','[]'::jsonb,$8,'presidential_order') RETURNING id`,
    [wid, ev.category, `توجيه رئاسي: ${ev.title_ar}`, follow, ev.place_ar, ev.country_id, ev.governorate_id,
      JSON.stringify({ parent_event_id: ev.id, action: action.id, ministry })])).rows[0];
  await d.query(`UPDATE events SET status='actioned', actions = actions || $2::jsonb WHERE id=$1`,
    [ev.id, JSON.stringify([{ action: action.id, at: new Date().toISOString(), follow_event_id: ins.id }])]);
  await d.query(
    `INSERT INTO notifications (world_id,event_id,level,title_ar,body_ar) VALUES ($1,$2,'low',$3,$4)`,
    [wid, ins.id, `تم تنفيذ التوجيه`, follow]);
  return { ok: true, follow_event_id: ins.id };
}
