// One-off: bring Egypt's budget figures to EGP scale and recompute ministry budgets.
import { db } from '../src/db.mjs';
import { getWorld } from '../src/sim/engine.mjs';

const d = await db();
const w = await getWorld();
const e = (await d.query('SELECT gdp_usd, fx_egp_usd, budget_expense FROM egypt_state WHERE world_id=$1', [w.id])).rows[0];
const gdp = Number(e.gdp_usd);
const fx = Number(e.fx_egp_usd);
const expense = gdp * fx * 0.27;
const revenue = gdp * fx * 0.21;
const debt = gdp * 0.9;
await d.query('UPDATE egypt_state SET budget_expense=$2, budget_revenue=$3, debt_usd=$4 WHERE world_id=$1', [w.id, expense, revenue, debt]);
const mins = (await d.query('SELECT m.id, m.share_of_budget, ms.budget_egp FROM ministries m JOIN ministry_state ms ON ms.ministry_id=m.id AND ms.world_id=$1', [w.id])).rows;
for (const m of mins) {
  const budget = Math.round(expense * Number(m.share_of_budget));
  await d.query('UPDATE ministry_state SET budget_egp=$3 WHERE world_id=$1 AND ministry_id=$2', [w.id, m.id, budget]);
}
console.log({ expense: Math.round(expense / 1e9), revenue: Math.round(revenue / 1e9), debt: Math.round(debt / 1e9), ministries: mins.length });
await d.close();
