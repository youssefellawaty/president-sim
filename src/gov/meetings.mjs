// الاجتماعات والقرارات: مريم بتجهز أجندة من بيانات المحافظة، والمحافظ بيقرر بأثر حقيقي.
import { db } from '../db.mjs';

export async function ensureMeetings(worldId) {
  const d = await db();
  const open = (await d.query("SELECT count(*)::int AS n FROM gov_meetings WHERE status='proposed'")).rows[0].n;
  if (open >= 3) return { created: 0 };
  const ideas = [];

  const late = (await d.query(
    `SELECT p.*, c.name_ar AS center FROM gov_projects p JOIN gov_centers c ON c.id=p.center_id
     WHERE p.status='running' AND p.due_at < now() AND p.progress < 90 LIMIT 1`)).rows[0];
  if (late) ideas.push({ kind: 'project', title: `متابعة تأخر: ${late.name_ar}`, topic: `المشروع في ${late.center} متأخر عن موعده وتقدمه ${Math.round(late.progress)}%. محتاج قرار: جدول زمني جديد ولا إعادة توزيع ميزانية.` });

  const urgent = (await d.query(
    `SELECT i.*, c.name_ar AS center FROM gov_issues i JOIN gov_centers c ON c.id=i.center_id
     WHERE i.status='open' AND i.priority=1 LIMIT 1`)).rows[0];
  if (urgent) ideas.push({ kind: 'issue', title: `جلسة طارئة: ${urgent.center}`, topic: `${urgent.text_ar} — ${urgent.beneficiaries} مستفيد، وتكلفة الحل ${Math.round(Number(urgent.cost) / 1e6)} مليون جنيه.` });

  const budget = (await d.query('SELECT budget_total, budget_spent FROM gov_state WHERE world_id=$1', [worldId])).rows[0];
  if (budget && Number(budget.budget_spent) / Number(budget.budget_total) > 0.6) {
    ideas.push({ kind: 'budget', title: 'مراجعة الميزانية', topic: `اتصرف ${Math.round(Number(budget.budget_spent) / 1e6)} مليون من ${Math.round(Number(budget.budget_total) / 1e6)} مليون. محتاج ترتيب أولويات للصرف.` });
  }
  const weak = (await d.query('SELECT name_ar, services FROM gov_centers ORDER BY services ASC LIMIT 1')).rows[0];
  if (weak) ideas.push({ kind: 'center', title: `خطة تطوير ${weak.name_ar}`, topic: `المركز أقل مركز في الخدمات (${Math.round(weak.services)}%). محتاج خطة تطوير عاجلة.` });

  let created = 0;
  for (const i of ideas) {
    if (open + created >= 3) break;
    const dup = (await d.query("SELECT 1 FROM gov_meetings WHERE title_ar=$1 AND status='proposed' LIMIT 1", [i.title])).rows[0];
    if (dup) continue;
    await d.query('INSERT INTO gov_meetings (world_id,title_ar,topic_ar,kind) VALUES ($1,$2,$3,$4)', [worldId, i.title, i.topic, i.kind]);
    created += 1;
  }
  return { created };
}

export async function listMeetings(worldId) {
  const d = await db();
  await ensureMeetings(worldId);
  return (await d.query(
    `SELECT * FROM gov_meetings WHERE world_id=$1 ORDER BY CASE status WHEN 'proposed' THEN 0 ELSE 1 END, created_at DESC LIMIT 20`,
    [worldId])).rows;
}

// القرار: موافقة / رفض / تأجيل — كل واحد ليه أثر مختلف.
export async function decideMeeting(worldId, id, action) {
  const d = await db();
  const m = (await d.query('SELECT * FROM gov_meetings WHERE id=$1 AND world_id=$2', [id, worldId])).rows[0];
  if (!m) return null;
  const map = { approve: 'approved', reject: 'rejected', postpone: 'postponed' };
  const status = map[action];
  if (!status) return null;
  const text = {
    approve: 'تمت الموافقة — القرار دخل حيز التنفيذ.',
    reject: 'تم الرفض — الموضوع اتأرشف للدراسة.',
    postpone: 'تم التأجيل — هيرجع على الأجندة لاحقًا.',
  }[action];
  await d.query('UPDATE gov_meetings SET status=$2, decision_ar=$3, decided_at=now() WHERE id=$1', [id, status, text]);
  if (status === 'approved') {
    // الموافقة على جلسة تطوير مركز بترفع مؤشراته فعليًا
    if (m.kind === 'center') {
      const name = String(m.title_ar).replace('خطة تطوير ', '');
      await d.query('UPDATE gov_centers SET services=LEAST(100,services+2), roads=LEAST(100,roads+1), cleanliness=LEAST(100,cleanliness+1), updated_at=now() WHERE name_ar=$1', [name]);
      await d.query('UPDATE gov_state SET services=LEAST(100,services+1), satisfaction=LEAST(100,satisfaction+1), updated_at=now() WHERE world_id=$1', [worldId]);
    }
    if (m.kind === 'budget') {
      await d.query('UPDATE gov_state SET budget_efficiency=LEAST(100,budget_efficiency+3), updated_at=now() WHERE world_id=$1', [worldId]);
    }
    if (m.kind === 'issue') {
      await d.query("UPDATE gov_issues SET status='resolved', resolved_at=now() WHERE status='open' AND priority=1");
      await d.query('UPDATE gov_state SET satisfaction=LEAST(100,satisfaction+1.5), updated_at=now() WHERE world_id=$1', [worldId]);
    }
  }
  return { ...m, status, decision_ar: text };
}
