// Deterministic continuous-time simulation.
// Rules and arithmetic produce every number; AI is never used here.
// Each 5-minute window is applied once and recorded in sim_ticks, so restarts and
// repeated requests can never apply the same window twice.
import { db } from '../db.mjs';
import { makeRng, hashString } from './rng.mjs';
import { TEMPLATES } from './templates.mjs';

const CATEGORY_RATE = { emergency: 0.22, social: 0.30, economic: 0.15, political: 0.20, positive: 0.25, international: 0.12 };
const HOURS_PER_YEAR = 8760;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

export async function advance(worldId, nowMs = Date.now()) {
  const d = await db();
  return d.withLock(async (tx) => {
    const world = (await tx.query('SELECT * FROM worlds WHERE id=$1 FOR UPDATE', [worldId])).rows[0];
    if (!world) throw new Error('world not found');

    const tickMs = world.tick_seconds * 1000;
    const startMs = new Date(world.sim_start_at).getTime();
    const lastMs = new Date(world.last_tick_at).getTime();
    const fromIndex = Math.floor((lastMs - startMs) / tickMs);
    const toIndex = Math.floor((nowMs - startMs) / tickMs);
    const steps = Math.max(0, toIndex - fromIndex);

    const egy = (await tx.query('SELECT * FROM egypt_state WHERE world_id=$1', [worldId])).rows[0];
    if (!egy) throw new Error('egypt state missing');
    const state = {
      gdp: Number(egy.gdp_usd), growth: Number(egy.gdp_growth), inflation: Number(egy.inflation),
      fx: Number(egy.fx_egp_usd), unemployment: Number(egy.unemployment), reserves: Number(egy.reserves_usd),
      debt: Number(egy.debt_usd), revenue: Number(egy.budget_revenue), expense: Number(egy.budget_expense),
      population: Number(egy.population), tourism: Number(egy.tourism_revenue || 0),
      stability: Number(egy.stability), satisfaction: Number(egy.public_satisfaction),
    };

    const govs = (await tx.query(
      `SELECT gs.governorate_id, gs.governor_name, gs.satisfaction, g.name_ar
       FROM governorate_state gs JOIN governorates g ON g.id = gs.governorate_id WHERE gs.world_id=$1 ORDER BY g.name_ar`,
      [worldId],
    )).rows.map((r) => ({ id: r.governorate_id, governor: r.governor_name, name: r.name_ar, sat: Number(r.satisfaction) }));

    const countryRows = (await tx.query(
      `SELECT cs.country_id, c.iso3, c.name_ar, cs.stability, cs.tension_with_egypt, cs.gdp_usd, cs.inflation, cs.unemployment, cs.unrest
       FROM country_state cs JOIN countries c ON c.id = cs.country_id WHERE cs.world_id=$1`,
      [worldId],
    )).rows;
    const countries = countryRows.map((r) => ({
      id: r.country_id, iso3: r.iso3, name: r.name_ar,
      stability: Number(r.stability), tension: Number(r.tension_with_egypt),
      gdp: Number(r.gdp_usd || 0), inflation: Number(r.inflation || 3), unemployment: Number(r.unemployment || 8),
      unrest: Number(r.unrest || 0),
    }));
    const foreign = countries.filter((c) => c.iso3 !== 'EGY');

    const dtHours = world.tick_seconds / 3600;
    const events = [];
    const notifications = [];
    let lastNotifMs = 0;

    for (let i = fromIndex + 1; i <= toIndex; i++) {
      const tMs = startMs + i * tickMs;
      const rng = makeRng(hashString(`${world.seed}:${i}`));

      // ---- Egypt macro step (deterministic rules) ----
      const days = dtHours / 24;
      state.gdp *= 1 + (state.growth / 100) * (dtHours / HOURS_PER_YEAR);
      state.inflation = clamp(state.inflation + (10 - state.inflation) * 0.02 * days + (rng() - 0.5) * 0.02, -2, 90);
      state.fx = clamp(state.fx * (1 + ((state.inflation - 3) / 100) * (days / 365)) * (1 + (rng() - 0.5) * 0.0008), 5, 400);
      state.unemployment = clamp(state.unemployment + (7.5 - state.unemployment) * 0.004 * days + (rng() - 0.5) * 0.004, 3, 30);
      state.debt += state.debt * (0.18 / 365) * days;
      state.reserves = clamp(state.reserves + (state.tourism / 365) * days * 0.12 + (rng() - 0.5) * 4e6, 5e9, 3e11);
      state.revenue += state.gdp * (0.21 / 365) * days;
      state.expense += state.gdp * (0.27 / 365) * days;
      state.satisfaction = clamp(state.satisfaction + ((62 - state.inflation) * 0.01 - (state.unemployment - 7) * 0.02) * days + (rng() - 0.5) * 0.02, 5, 95);
      state.stability = clamp(state.stability + (64 - state.stability) * 0.01 * days + (rng() - 0.5) * 0.05, 10, 99);
      state.population += state.population * (1.6 / 100 / 365) * days;

      // ---- country drift, hourly ----
      if (i % Math.max(1, Math.round(3600 / world.tick_seconds)) === 0) {
        for (const c of foreign) {
          c.stability = clamp(c.stability + (60 - c.stability) * 0.004 + (rng() - 0.5) * 0.6, 5, 99);
          c.tension = clamp(c.tension + (rng() - 0.5) * 0.8, 0, 100);
          c.unrest = clamp(c.unrest + (60 - c.stability) * 0.002 + (rng() - 0.5) * 0.4, 0, 100);
          if (c.gdp) c.gdp *= 1 + (0.025 / HOURS_PER_YEAR) * dtHours;
          c.inflation = clamp(c.inflation + (rng() - 0.5) * 0.05, -2, 200);
        }
      }

      // ---- event generation ----
      for (const [category, rate] of Object.entries(CATEGORY_RATE)) {
        const p = rate * dtHours;
        if (rng() > p) continue;
        const list = TEMPLATES[category];
        const tpl = list[Math.floor(rng() * list.length)];
        const gov = govs[Math.floor(rng() * govs.length)];
        const other = foreign[Math.floor(rng() * foreign.length)];
        const n = 2 + Math.floor(rng() * 9);
        const body = tpl.b.replaceAll('{gov}', gov.name).replaceAll('{n}', String(n)).replaceAll('{c}', other.name).replaceAll('{city}', 'القاهرة');
        const title = tpl.t.replaceAll('{gov}', gov.name).replaceAll('{c}', other.name);
        const ev = {
          at: new Date(tMs).toISOString(), window: i, category, severity: tpl.s,
          title, body,
          place: category === 'international' ? 'خارجي' : `محافظة ${gov.name}`,
          governorate: category === 'international' ? null : gov.id,
          country: category === 'international' ? other.id : null,
        };
        events.push(ev);

        if (category === 'international') other.tension = clamp(other.tension + (tpl.s === 'high' ? 4 : 1.5), 0, 100);
        if (tpl.s === 'high' && category !== 'positive') state.stability = clamp(state.stability - 0.25, 5, 99);
        if (category === 'positive') state.satisfaction = clamp(state.satisfaction + 0.15, 5, 95);
        if (category !== 'international') gov.sat = clamp(gov.sat - (tpl.s === 'high' ? 0.6 : 0.2), 5, 95);

        if ((tpl.s === 'high' || tpl.s === 'critical') && tMs - lastNotifMs > 20 * 60 * 1000 && notifications.length < 80) {
          lastNotifMs = tMs;
          notifications.push({ at: new Date(tMs).toISOString(), level: tpl.s, title, body, eventIndex: events.length - 1 });
        }
      }

      // ---- decisions that came due ----
      if (i % Math.max(1, Math.round(3600 / world.tick_seconds)) === 0) {
        await tx.query(
          `UPDATE decisions SET status='completed', completed_at=$2 WHERE world_id=$1 AND status='executing' AND due_at IS NOT NULL AND due_at <= $2`,
          [worldId, new Date(tMs).toISOString()],
        );
      }
    }

    // ---- projects and ministry budgets advance with real elapsed time ----
    const elapsedHours = steps * dtHours;
    await tx.query(
      `UPDATE projects SET
         progress = LEAST(100, GREATEST(0, ROUND(EXTRACT(EPOCH FROM (now() - started_at)) * 100.0 / NULLIF(EXTRACT(EPOCH FROM (due_at - started_at)),0)))),
         spent_egp = LEAST(cost_egp, cost_egp * LEAST(1, EXTRACT(EPOCH FROM (now() - started_at)) / NULLIF(EXTRACT(EPOCH FROM (due_at - started_at)),0))),
         status = CASE WHEN now() >= due_at THEN 'completed' ELSE 'running' END
       WHERE world_id=$1 AND status='running'`, [worldId]);
    await tx.query(
      `UPDATE ministry_state ms SET
         spent_egp = LEAST(ms.budget_egp, COALESCE(ms.spent_egp,0) + ms.budget_egp * ($2::numeric / 8760.0)),
         performance = LEAST(100, GREATEST(0, COALESCE(ms.performance,60) + (COALESCE(ms.satisfaction,60) - COALESCE(ms.performance,60)) * 0.001 * $2)),
         updated_at = now()
       WHERE ms.world_id=$1`, [worldId, elapsedHours]);

    if (steps > 0) {
      const { driftMarkets } = await import('../diplomacy.mjs');
      try { await driftMarkets(worldId, elapsedHours, tx.query); } catch (e) { console.error('markets', e.message); }
    }

    const newLastMs = startMs + toIndex * tickMs;

    // ---- single write-back ----
    await tx.query(
      `UPDATE egypt_state SET gdp_usd=$2, gdp_growth=$3, inflation=$4, fx_egp_usd=$5, unemployment=$6, reserves_usd=$7, debt_usd=$8,
         budget_revenue=$9, budget_expense=$10, population=$11, stability=$12, public_satisfaction=$13, updated_at=now() WHERE world_id=$1`,
      [worldId, round(state.gdp, 0), round(state.growth, 2), round(state.inflation, 2), round(state.fx, 3), round(state.unemployment, 2),
        round(state.reserves, 0), round(state.debt, 0), round(state.revenue, 0), round(state.expense, 0), Math.round(state.population),
        round(state.stability, 1), round(state.satisfaction, 1)],
    );

    if (foreign.length) {
      const ids = foreign.map((c) => c.id);
      const stab = foreign.map((c) => round(c.stability, 1));
      const ten = foreign.map((c) => round(c.tension, 1));
      const unr = foreign.map((c) => round(c.unrest, 1));
      const gdp = foreign.map((c) => round(c.gdp, 0));
      const infl = foreign.map((c) => round(c.inflation, 2));
      await tx.query(
        `UPDATE country_state cs SET stability=v.stab, tension_with_egypt=v.ten, unrest=v.unr, gdp_usd=v.gdp, inflation=v.infl, updated_at=now()
         FROM (SELECT unnest($2::text[]) AS country_id, unnest($3::numeric[]) AS stab, unnest($4::numeric[]) AS ten,
                      unnest($5::numeric[]) AS unr, unnest($6::numeric[]) AS gdp, unnest($7::numeric[]) AS infl) v
         WHERE cs.world_id=$1 AND cs.country_id = v.country_id`,
        [worldId, ids, stab, ten, unr, gdp, infl],
      );
    }

    for (const g of govs) {
      await tx.query(`UPDATE governorate_state SET satisfaction=$3, updated_at=now() WHERE world_id=$1 AND governorate_id=$2`, [worldId, g.id, round(g.sat, 1)]);
    }

    const insertedEvents = [];
    for (const ev of events) {
      const r = await tx.query(
        `INSERT INTO events (world_id,window_index,occurred_at,category,severity,title_ar,body_ar,place_ar,country_id,governorate_id,status,actions,meta,source_kind)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'open','[]'::jsonb,$11,'simulation') RETURNING id`,
        [worldId, ev.window, ev.at, ev.category, ev.severity, ev.title, ev.body, ev.place, ev.country, ev.governorate, JSON.stringify({ generated_by: 'rule_engine' })],
      );
      insertedEvents.push(r.rows[0].id);
    }
    for (const n of notifications) {
      await tx.query(
        `INSERT INTO notifications (world_id,event_id,level,title_ar,body_ar,created_at) VALUES ($1,$2,$3,$4,$5,$6)`,
        [worldId, insertedEvents[n.eventIndex] ?? null, n.level, n.title, n.body, n.at],
      );
    }

    if (steps > 0) {
      await tx.query(
        `INSERT INTO sim_ticks (world_id, window_index)
         SELECT $1, g FROM generate_series($2::bigint + 1, $3::bigint) g
         ON CONFLICT DO NOTHING`,
        [worldId, fromIndex, toIndex],
      );
      await tx.query('UPDATE worlds SET last_tick_at=$2 WHERE id=$1', [worldId, new Date(newLastMs).toISOString()]);
      await tx.query(
        `INSERT INTO world_log (world_id,window_index,at,kind,text_ar,meta) VALUES ($1,$2,$3,'advance',$4,$5)`,
        [worldId, toIndex, new Date(newLastMs).toISOString(), `تقدّم العالم ${steps} نافذة (${round((steps * world.tick_seconds) / 3600, 2)} ساعة)`, JSON.stringify({ steps, events: events.length })],
      );
    }

    return { steps, from: new Date(lastMs).toISOString(), to: new Date(newLastMs).toISOString(), events: events.length, notifications: notifications.length };
  });
}

export async function getWorld() {
  const d = await db();
  const w = (await d.query('SELECT * FROM worlds ORDER BY id LIMIT 1')).rows[0];
  if (!w) throw new Error('no world seeded');
  return w;
}

export async function touchSeen(worldId, atIso) {
  const d = await db();
  await d.query('UPDATE worlds SET last_seen_at=$2 WHERE id=$1', [worldId, atIso]);
}
