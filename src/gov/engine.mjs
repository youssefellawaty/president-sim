// محرك وقت GOVERNOR: الوقت بيمشي بسرعة يختارها المحافظ، والمشروعات بتتقدم لوحدها.
import { db } from '../db.mjs';

const STAGE_BY_PROGRESS = (p) => (p >= 95 ? 'ready' : p >= 70 ? 'finishing' : p >= 10 ? 'construction' : 'site_prep');

export async function tickGovernorate(worldId) {
  const d = await db();
  const st = (await d.query('SELECT speed, last_tick_at, game_minutes FROM gov_state WHERE world_id=$1', [worldId])).rows[0];
  if (!st) return { advanced_days: 0 };
  const speed = Number(st.speed || 1);
  const now = Date.now();
  const last = st.last_tick_at ? new Date(st.last_tick_at).getTime() : now;
  const realMin = Math.max(0, (now - last) / 60000);
  const elapsedMin = realMin * speed;
  if (elapsedMin < 0.2) return { advanced_days: 0, speed };
  // دقيقة حقيقية = يوم لعب عند سرعة ١× (و٢٤ يوم/دقيقة عند ٢٤×). بنسقّف القفزة عند ٦٠ يوم عشان الرجوع بعد غياب.
  const gameDays = Math.min(60, elapsedMin);
  const running = (await d.query("SELECT * FROM gov_projects WHERE status='running'", [])).rows;
  let finished = 0, advanced = 0;
  for (const p of running) {
    const dur = Math.max(1, Number(p.duration_days || 90));
    const delta = (gameDays / dur) * 100;
    if (delta <= 0) continue;
    const next = Math.min(100, Number(p.progress || 0) + delta);
    const stage = STAGE_BY_PROGRESS(next);
    const status = next >= 100 ? 'ready' : 'running';
    await d.query('UPDATE gov_projects SET progress=$2, stage=$3, status=$4 WHERE id=$1', [p.id, next, stage, status]);
    if (next >= 100) finished += 1;
    advanced += 1;
  }
  const totalMin = Number(st.game_minutes || 0) + elapsedMin;
  const day = 1 + Math.floor(totalMin / 1);
  await d.query('UPDATE gov_state SET last_tick_at=now(), game_minutes=$2, day=$3, updated_at=now() WHERE world_id=$1',
    [worldId, totalMin, day]);
  return { advanced_days: Math.round(gameDays * 100) / 100, projects: advanced, ready: finished, day, speed };
}

export async function setSpeed(worldId, speed) {
  const d = await db();
  const v = [0, 1, 4, 24].includes(Number(speed)) ? Number(speed) : 1;
  await d.query('UPDATE gov_state SET speed=$2, last_tick_at=now() WHERE world_id=$1', [worldId, v]);
  return v;
}

// افتتاح مشروع جاهز: بيأثر على مؤشرات المحافظة والمركز فعلًا.
export async function openProject(worldId, id) {
  const d = await db();
  const p = (await d.query("SELECT * FROM gov_projects WHERE id=$1 AND status='ready'", [id])).rows[0];
  if (!p) return { error: 'not_ready' };
  await d.query("UPDATE gov_projects SET status='done', stage='done', progress=100 WHERE id=$1", [id]);
  const map = { health: 'health', education: 'education', roads: 'roads', industry: 'jobs', agriculture: 'jobs', housing: 'services', services: 'services', coast: 'services' };
  const col = map[p.sector] || 'services';
  const bump = p.sector === 'health' || p.sector === 'education' ? 2.5 : 1.5;
  await d.query(`UPDATE gov_state SET ${col} = LEAST(100, ${col} + $2), satisfaction = LEAST(100, satisfaction + 1), updated_at=now() WHERE world_id=$1`,
    [worldId, bump]);
  await d.query(`UPDATE gov_centers SET ${col === 'jobs' ? 'jobs' : col} = LEAST(100, ${col === 'jobs' ? 'jobs' : col} + $2), updated_at=now() WHERE id=$1`,
    [p.center_id, bump]);
  return { project: p, effect: `${col} +${bump}%` };
}
