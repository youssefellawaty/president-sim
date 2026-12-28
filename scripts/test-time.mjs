// Proves the world clock keeps running while the game is closed, survives a restart,
// and never applies the same window twice.
import { db } from '../src/db.mjs';
import { advance, getWorld } from '../src/sim/engine.mjs';

const ok = (label, cond, extra = '') => console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${extra ? '  ' + extra : ''}`);

const d = await db();
const w0 = await getWorld();

// 0. sync to now first (a dev database may be days behind), then take a baseline
await advance(w0.id);
const before = (await d.query('SELECT count(*)::int n FROM events WHERE world_id=$1', [w0.id])).rows[0].n;

// 1. the world is already at real Cairo time (catch-up to now)
const now = Date.now();
const lagMin = (now - new Date((await getWorld()).last_tick_at).getTime()) / 60000;
ok('world is at real Cairo time (lag < 5 min after advance)', lagMin < 5, `lag=${lagMin.toFixed(1)}m`);

// 2. simulate 72 hours with the game closed: rewind the world 3 days, then reopen
await d.query('UPDATE worlds SET last_tick_at = last_tick_at - interval \'72 hours\', last_seen_at = now() - interval \'72 hours\' WHERE id=$1', [w0.id]);
const rewound = await getWorld();
const r1 = await advance(w0.id);
ok('72h closed -> catch-up applied in one call', r1.steps >= 860 && r1.steps <= 870, `steps=${r1.steps} events=${r1.events}`);
const after = (await d.query('SELECT count(*)::int n FROM events WHERE world_id=$1', [w0.id])).rows[0].n;
ok('events were generated during the absence', after > before, `+${after - before}`);

// 3. absence report for the returning president
const since = rewound.last_seen_at;
const absent = (await d.query(
  `SELECT count(*)::int n, min(occurred_at) a, max(occurred_at) b FROM events WHERE world_id=$1 AND occurred_at > $2`,
  [w0.id, since])).rows[0];
ok('absence report covers the 72h window', absent.n > 0, `events=${absent.n} from=${absent.a?.toISOString?.() ?? absent.a}`);

// 4. idempotency: a second call must not advance or duplicate
const r2 = await advance(w0.id);
ok('second call advances nothing', r2.steps === 0, `steps=${r2.steps}`);
const after2 = (await d.query('SELECT count(*)::int n FROM events WHERE world_id=$1', [w0.id])).rows[0].n;
ok('no duplicated events', after2 === after, `${after2}`);

// 5. restart is tested in a separate process: scripts/test-time-restart.mjs
const lag2 = (Date.now() - new Date((await getWorld()).last_tick_at).getTime()) / 60000;
ok('clock equal to real time after catch-up', lag2 < 5, `lag=${lag2.toFixed(1)}m`);
await d.close();
