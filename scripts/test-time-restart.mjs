// Runs in a fresh process: proves the world survived a server restart.
import { db } from '../src/db.mjs';
import { advance, getWorld } from '../src/sim/engine.mjs';
const ok = (label, cond, extra = '') => console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? '  ' + extra : ''}`);
const d = await db();
const w = await getWorld();
const st = (await d.query('SELECT gdp_usd, inflation, fx_egp_usd, public_satisfaction, updated_at FROM egypt_state WHERE world_id=$1', [w.id])).rows[0];
const before = (await d.query('SELECT count(*)::int n FROM events WHERE world_id=$1', [w.id])).rows[0].n;
ok('after restart: state persisted', Number(st.gdp_usd) > 0 && !!st.updated_at, `gdp=${Math.round(Number(st.gdp_usd) / 1e9)}B inflation=${st.inflation} fx=${st.fx_egp_usd}`);
const r = await advance(w.id);
ok('after restart: old windows are not re-run', r.steps === 0, `steps=${r.steps}`);
const after = (await d.query('SELECT count(*)::int n FROM events WHERE world_id=$1', [w.id])).rows[0].n;
ok('after restart: no duplicated events', after === before, `${after}`);
const ledger = (await d.query('SELECT count(*)::int n, count(DISTINCT window_index)::int u FROM sim_ticks WHERE world_id=$1', [w.id])).rows[0];
ok('ledger has no duplicate windows', ledger.n === ledger.u, `rows=${ledger.n}`);
const lag = (Date.now() - new Date((await getWorld()).last_tick_at).getTime()) / 60000;
ok('clock still equal to real Cairo time', lag < 5, `lag=${lag.toFixed(1)}m`);
console.log('cairo now:', new Date().toLocaleString('ar-EG', { timeZone: 'Africa/Cairo', hour12: true }));
await d.close();
