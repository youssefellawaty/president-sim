// واجهة GOVERNOR: كل رقم هنا من قاعدة البيانات أو من كتالوج المشروعات.
import { db } from '../db.mjs';
import { seedGovernorate, ensureIssues, seedOfficials, PROJECT_TYPES } from './seed.mjs';

const num = (v) => (v == null ? 0 : Number(v));

export async function govHome(worldId) {
  const d = await db();
  await seedGovernorate(worldId);
  await ensureIssues(worldId);
  await seedOfficials(worldId);
  const st = (await d.query('SELECT * FROM gov_state WHERE world_id=$1', [worldId])).rows[0] || {};
  const centers = (await d.query(
    `SELECT c.id, c.name_ar, c.population, c.services, c.roads, c.education, c.health, c.cleanliness,
            (SELECT count(*)::int FROM gov_villages v WHERE v.center_id=c.id) AS villages,
            (SELECT count(*)::int FROM gov_projects p WHERE p.center_id=c.id AND p.status='running') AS running,
            (SELECT count(*)::int FROM gov_issues i WHERE i.center_id=c.id AND i.status='open') AS issues
     FROM gov_centers c ORDER BY c.population DESC`)).rows;
  const projects = (await d.query(
    `SELECT p.*, c.name_ar AS center FROM gov_projects p JOIN gov_centers c ON c.id=p.center_id
     WHERE p.status IN ('approved','running') ORDER BY p.created_at DESC LIMIT 12`)).rows;
  const issues = (await d.query(
    `SELECT i.*, c.name_ar AS center, v.name_ar AS village FROM gov_issues i
     JOIN gov_centers c ON c.id=i.center_id LEFT JOIN gov_villages v ON v.id=i.village_id
     WHERE i.status='open' ORDER BY i.priority ASC, i.created_at DESC LIMIT 10`)).rows;
  return {
    state: {
      budget_total: num(st.budget_total), budget_spent: num(st.budget_spent), revenue: num(st.revenue),
      services: num(st.services), roads: num(st.roads), education: num(st.education), health: num(st.health),
      jobs: num(st.jobs), economy: num(st.economy), satisfaction: num(st.satisfaction),
      cleanliness: num(st.cleanliness), budget_efficiency: num(st.budget_efficiency), balance: num(st.balance),
      day: st.day || 1, speed: Number(st.speed || 1),
    },
    centers, projects, issues,
    totals: {
      centers: centers.length,
      villages: centers.reduce((a, c) => a + Number(c.villages || 0), 0),
      population: centers.reduce((a, c) => a + Number(c.population || 0), 0),
      running: projects.length,
    },
    catalog: PROJECT_TYPES,
  };
}

export async function createProject(worldId, body) {
  const d = await db();
  const type = PROJECT_TYPES.find((t) => t.id === body.type_id);
  if (!type) return { error: 'نوع المشروع غير معروف' };
  const center = (await d.query('SELECT id, name_ar FROM gov_centers WHERE id=$1', [body.center_id])).rows[0];
  if (!center) return { error: 'المركز غير موجود' };
  const st = (await d.query('SELECT * FROM gov_state WHERE world_id=$1', [worldId])).rows[0];
  const remaining = num(st.budget_total) - num(st.budget_spent);
  const allocated = Number(body.allocated || type.cost);
  if (allocated > remaining) return { error: `الميزانية المتاحة ${Math.round(remaining / 1e6)} مليون جنيه فقط` };
  if (allocated < type.cost * 0.5) return { error: 'المخصص أقل من نصف التكلفة — مشروع غير قابل للتنفيذ' };

  let lat = null, lon = null, villageId = null, villageName = null;
  if (body.village_id) {
    const v = (await d.query('SELECT id, name_ar, lat, lon FROM gov_villages WHERE id=$1', [body.village_id])).rows[0];
    if (v) { villageId = v.id; villageName = v.name_ar; lat = Number(v.lat); lon = Number(v.lon); }
  }
  if (lat == null) {
    const c = (await d.query('SELECT lat, lon FROM gov_villages WHERE center_id=$1 AND lat IS NOT NULL LIMIT 1', [center.id])).rows[0];
    if (c) { lat = Number(c.lat); lon = Number(c.lon); }
  }
  const dueAt = new Date(Date.now() + type.days * 86400000).toISOString();
  const row = (await d.query(
    `INSERT INTO gov_projects (center_id,village_id,sector,type_id,name_ar,cost,allocated,duration_days,progress,stage,jobs,lat,lon,status,started_at,due_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,0,'site_prep',$9,$10,$11,'running',now(),$12) RETURNING *`,
    [center.id, villageId, type.sector, type.id, `${type.name_ar} — ${villageName || center.name_ar}`,
     type.cost, allocated, type.days, type.jobs, lat, lon, dueAt])).rows[0];
  await d.query('UPDATE gov_state SET budget_spent = budget_spent + $2, updated_at=now() WHERE world_id=$1', [worldId, allocated]);
  return { project: row, center: center.name_ar, village: villageName };
}

export async function centerDetail(worldId, centerId) {
  const d = await db();
  const c = (await d.query('SELECT * FROM gov_centers WHERE id=$1', [centerId])).rows[0];
  if (!c) return { error: 'not_found' };
  const villages = (await d.query('SELECT id, name_ar, lat, lon, kind FROM gov_villages WHERE center_id=$1 ORDER BY name_ar', [centerId])).rows;
  const projects = (await d.query("SELECT * FROM gov_projects WHERE center_id=$1 AND status IN ('approved','running') ORDER BY created_at DESC", [centerId])).rows;
  const issues = (await d.query("SELECT * FROM gov_issues WHERE center_id=$1 AND status='open' ORDER BY priority", [centerId])).rows;
  return { center: c, villages, projects, issues };
}

export async function listProjects(worldId) {
  const d = await db();
  return (await d.query(
    `SELECT p.*, c.name_ar AS center, v.name_ar AS village FROM gov_projects p
     JOIN gov_centers c ON c.id=p.center_id LEFT JOIN gov_villages v ON v.id=p.village_id
     ORDER BY CASE p.status WHEN 'running' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END, p.created_at DESC LIMIT 60`)).rows;
}

export async function govBudget(worldId) {
  const d = await db();
  const st = (await d.query('SELECT * FROM gov_state WHERE world_id=$1', [worldId])).rows[0] || {};
  const bySector = (await d.query(
    `SELECT sector, COALESCE(SUM(allocated),0) AS spent, count(*)::int AS n FROM gov_projects GROUP BY sector ORDER BY spent DESC`)).rows;
  return { state: st, by_sector: bySector };
}

export async function govIssues(worldId) {
  const d = await db();
  return (await d.query(
    `SELECT i.*, c.name_ar AS center, v.name_ar AS village FROM gov_issues i
     JOIN gov_centers c ON c.id=i.center_id LEFT JOIN gov_villages v ON v.id=i.village_id
     ORDER BY CASE i.status WHEN 'open' THEN 0 ELSE 1 END, i.priority ASC LIMIT 40`)).rows;
}

export async function resolveIssue(worldId, id) {
  const d = await db();
  const i = (await d.query("UPDATE gov_issues SET status='resolved', resolved_at=now() WHERE id=$1 AND status='open' RETURNING *", [id])).rows[0];
  if (!i) return null;
  const bump = { health: 'health', education: 'education', roads: 'roads', cleanliness: 'cleanliness', services: 'services' }[i.kind] || 'services';
  await d.query(`UPDATE gov_state SET ${bump} = LEAST(100, ${bump} + 1), satisfaction = LEAST(100, satisfaction + 0.5), updated_at=now() WHERE world_id=$1`, [worldId]);
  await d.query('UPDATE gov_centers SET updated_at=now() WHERE id=$1', [i.center_id]);
  return i;
}

export async function govOfficials(worldId) {
  const d = await db();
  const rows = (await d.query(
    `SELECT o.*, c.name_ar AS center FROM gov_officials o LEFT JOIN gov_centers c ON c.id=o.center_id
     ORDER BY CASE o.scope WHEN 'governorate' THEN 0 WHEN 'center' THEN 2 ELSE 1 END, o.performance DESC`)).rows;
  return rows;
}

export async function assignTask(worldId, id, text) {
  const d = await db();
  const o = (await d.query('SELECT * FROM gov_officials WHERE id=$1', [id])).rows[0];
  if (!o) return null;
  const tasks = Array.isArray(o.tasks) ? o.tasks : [];
  tasks.unshift({ at: new Date().toISOString(), text, status: 'open' });
  await d.query('UPDATE gov_officials SET tasks=$2::jsonb WHERE id=$1', [id, JSON.stringify(tasks.slice(0, 20))]);
  return { ...o, tasks };
}

export async function completeTask(worldId, id, index) {
  const d = await db();
  const o = (await d.query('SELECT * FROM gov_officials WHERE id=$1', [id])).rows[0];
  if (!o) return null;
  const tasks = Array.isArray(o.tasks) ? o.tasks : [];
  if (!tasks[index]) return null;
  tasks[index].status = 'done';
  tasks[index].done_at = new Date().toISOString();
  const perf = Math.min(100, Number(o.performance) + 1.5);
  await d.query('UPDATE gov_officials SET tasks=$2::jsonb, performance=$3 WHERE id=$1', [id, JSON.stringify(tasks), perf]);
  return { ...o, tasks, performance: perf };
}
