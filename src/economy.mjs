// الاقتصاد القطاعي والأمن القومي: قيم المحاكاة معلّمة، والتغيّر بقواعد فقط.
import { db } from './db.mjs';

const SECTORS = [
  ['agriculture', 'الزراعة', 11.2], ['industry', 'الصناعة', 15.8], ['petroleum', 'البترول والغاز', 7.5],
  ['tourism', 'السياحة', 5.1], ['suez', 'قناة السويس', 2.2], ['communications', 'الاتصالات وتقنية المعلومات', 4.6],
  ['construction', 'التشييد والبناء', 6.4], ['trade', 'التجارة الداخلية', 10.3], ['transport', 'النقل واللوجستيات', 5.7],
  ['services', 'الخدمات الحكومية', 8.1], ['remittances', 'تحويلات المصريين بالخارج', 6.9],
];

export async function seedSectors(worldId) {
  const d = await db();
  for (const [sector, name, share] of SECTORS) {
    await d.query(
      `INSERT INTO sectors (world_id,sector,name_ar,share_pct,growth_pct,updated_at) VALUES ($1,$2,$3,$4,0,now())
       ON CONFLICT (world_id,sector) DO NOTHING`, [worldId, sector, name, share]);
  }
  await d.query(`INSERT INTO security_state (world_id,updated_at) VALUES ($1,now()) ON CONFLICT (world_id) DO NOTHING`, [worldId]);
}

export async function driftEconomy(worldId) {
  const d = await db();
  const rows = (await d.query('SELECT sector, growth_pct FROM sectors WHERE world_id=$1', [worldId])).rows;
  for (const r of rows) {
    const change = (Math.random() - 0.45) * 0.6;
    const next = Math.max(-8, Math.min(12, Number(r.growth_pct) + change));
    await d.query('UPDATE sectors SET growth_pct=$3, updated_at=now() WHERE world_id=$1 AND sector=$2',
      [worldId, r.sector, Math.round(next * 100) / 100]);
  }
  const incidents = (await d.query(
    `SELECT count(*)::int AS n FROM events WHERE world_id=$1 AND category='security' AND occurred_at > now() - interval '24 hours'`,
    [worldId])).rows[0].n;
  const threat = Math.max(5, Math.min(100, 25 + incidents * 9 + Math.random() * 6));
  await d.query(
    `UPDATE security_state SET threat_level=$2, border_incidents=$3, updated_at=now() WHERE world_id=$1`,
    [worldId, Math.round(threat * 10) / 10, incidents]);
  return { sectors: rows.length, threat: Math.round(threat * 10) / 10 };
}

export async function economyOverview(worldId) {
  const d = await db();
  const sectors = (await d.query(
    'SELECT sector, name_ar, share_pct, growth_pct FROM sectors WHERE world_id=$1 ORDER BY share_pct DESC', [worldId])).rows;
  const e = (await d.query(
    'SELECT gdp_usd, gdp_growth, inflation, fx_egp_usd, unemployment, reserves_usd, debt_usd, budget_revenue, budget_expense, public_satisfaction FROM egypt_state WHERE world_id=$1',
    [worldId])).rows[0] || {};
  const markets = (await d.query('SELECT commodity, price_usd, change_pct FROM world_markets WHERE world_id=$1 ORDER BY commodity', [worldId])).rows;
  const top = [...sectors].sort((a, b) => Number(b.growth_pct) - Number(a.growth_pct));
  return { sectors, top_growing: top.slice(0, 3), weakest: top.slice(-3).reverse(), economy: e, markets };
}

export async function securityOverview(worldId) {
  const d = await db();
  const s = (await d.query('SELECT threat_level, army_readiness, border_incidents, updated_at FROM security_state WHERE world_id=$1', [worldId])).rows[0] || {};
  const events = (await d.query(
    `SELECT id, title_ar, severity, occurred_at FROM events WHERE world_id=$1 AND category IN ('security','military')
     ORDER BY occurred_at DESC LIMIT 6`, [worldId])).rows;
  return { security: s, events };
}
