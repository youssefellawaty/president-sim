// الدبلوماسية والاقتصاد العالمي: كل إجراء رئاسي له نتيجة محسوبة بقواعد، والدول لا توافق تلقائيًا.
import { db } from './db.mjs';

export const AGREEMENT_KINDS = [
  { id: 'trade', label_ar: 'اتفاقية تجارية', benefit: 'زيادة الصادرات' },
  { id: 'energy', label_ar: 'اتفاقية طاقة', benefit: 'تأمين إمدادات' },
  { id: 'security', label_ar: 'تفاهم أمني', benefit: 'تبادل معلومات' },
  { id: 'culture', label_ar: 'بروتوكول ثقافي', benefit: 'تبادل تعليمي' },
];

const rnd = () => Math.random();

export async function listDiplomacy(worldId) {
  const d = await db();
  const rows = (await d.query(
    `SELECT c.id, c.iso2, c.name_ar, c.name_en, cs.tension_with_egypt AS tension, cs.relation_label, cs.stability,
            cs.leader_name, c.gdp_usd, c.region
     FROM country_state cs JOIN countries c ON c.id = cs.country_id
     WHERE cs.world_id=$1 AND c.is_egypt = false`, [worldId])).rows;
  const partners = [...rows].sort((a, b) => Number(a.tension) - Number(b.tension)).slice(0, 8);
  const tense = [...rows].sort((a, b) => Number(b.tension) - Number(a.tension)).slice(0, 8);
  const agreements = (await d.query(
    `SELECT a.id, a.kind, a.title_ar, a.status, a.created_at, c.name_ar AS country
     FROM agreements a JOIN countries c ON c.id = a.country_id WHERE a.world_id=$1
     ORDER BY a.created_at DESC LIMIT 20`, [worldId])).rows;
  const markets = (await d.query('SELECT commodity, price_usd, change_pct FROM world_markets WHERE world_id=$1 ORDER BY commodity', [worldId])).rows;
  return { partners, tense, agreements, markets, kinds: AGREEMENT_KINDS };
}

// نتيجة المقترح: تعتمد على التوتر والاقتصاد وحجم الدولة — ولا تُقبل تلقائيًا.
function decide(kind, country, tension) {
  const base = 0.78 - tension / 100 - (kind === 'security' ? 0.18 : 0) - (kind === 'trade' ? -0.08 : 0);
  const roll = rnd();
  if (roll < Math.max(0.05, base)) return 'accepted';
  if (roll < Math.max(0.2, base + 0.25)) return 'negotiating';
  return 'rejected';
}

export async function proposeAgreement(worldId, countryId, kind) {
  const d = await db();
  const meta = AGREEMENT_KINDS.find((k) => k.id === kind);
  if (!meta) throw new Error('unknown agreement kind');
  const c = (await d.query(
    `SELECT c.name_ar, c.is_egypt, cs.tension_with_egypt AS tension FROM countries c JOIN country_state cs ON cs.country_id=c.id AND cs.world_id=$1 WHERE c.id=$2`,
    [worldId, countryId])).rows[0];
  if (!c) throw new Error('country not found');
  if (c.is_egypt) throw new Error('لا يمكن عقد اتفاقية مع مصر نفسها');
  const outcome = decide(kind, c, Number(c.tension));
  const title = `${meta.label_ar} مع ${c.name_ar}`;
  const ins = (await d.query(
    `INSERT INTO agreements (world_id,country_id,kind,title_ar,status,terms,decided_at)
     VALUES ($1,$2,$3,$4,$5,$6,now()) RETURNING id`,
    [worldId, countryId, kind, title, outcome, JSON.stringify({ benefit: meta.benefit, tension_at_proposal: Number(c.tension) })])).rows[0];

  const resultText = {
    accepted: `وافقت ${c.name_ar} على ${meta.label_ar}، وتم التوقيع مبدئيًا.`,
    negotiating: `${c.name_ar} قبلت التفاوض على ${meta.label_ar} وطلبت تعديلات على الشروط.`,
    rejected: `${c.name_ar} رفضت ${meta.label_ar} في ظروفها الحالية.`,
  }[outcome];

  await d.query(
    `INSERT INTO diplomatic_actions (world_id,country_id,action,note_ar,result_ar) VALUES ($1,$2,$3,$4,$5)`,
    [worldId, countryId, `propose_${kind}`, title, resultText]);
  await d.query(
    `INSERT INTO events (world_id,occurred_at,category,severity,title_ar,body_ar,place_ar,country_id,status,actions,meta,source_kind)
     VALUES ($1,now(),'international',$2,$3,$4,'خارجي',$5,'open','[]'::jsonb,$6,'simulation')`,
    [worldId, outcome === 'accepted' ? 'medium' : 'low', title, resultText, countryId, JSON.stringify({ agreement_id: ins.id, outcome })]);
  if (outcome === 'accepted') {
    await d.query(
      `UPDATE country_state SET tension_with_egypt = GREATEST(0, tension_with_egypt - 4), updated_at=now() WHERE world_id=$1 AND country_id=$2`,
      [worldId, countryId]);
  } else if (outcome === 'rejected') {
    await d.query(
      `UPDATE country_state SET tension_with_egypt = LEAST(100, tension_with_egypt + 1.5), updated_at=now() WHERE world_id=$1 AND country_id=$2`,
      [worldId, countryId]);
  }
  await d.query(
    `INSERT INTO notifications (world_id,event_id,level,title_ar,body_ar)
     SELECT $1, id, $2, $3, $4 FROM events WHERE world_id=$1 ORDER BY id DESC LIMIT 1`,
    [worldId, outcome === 'accepted' ? 'medium' : 'low', title, resultText]);
  return { agreement_id: ins.id, outcome, result: resultText, country: c.name_ar };
}

export async function seedMarkets(worldId) {
  const d = await db();
  const base = [
    ['برنت', 78.5], ['الغاز الطبيعي', 3.1], ['القمح', 265], ['الذرة', 190], ['الذهب', 2650], ['الأسمدة', 380],
  ];
  for (const [commodity, price] of base) {
    await d.query(
      `INSERT INTO world_markets (world_id,commodity,price_usd,change_pct,updated_at) VALUES ($1,$2,$3,0,now())
       ON CONFLICT (world_id,commodity) DO NOTHING`, [worldId, commodity, price]);
  }
}

// Runs inside the caller's transaction so it never opens a second connection
// (a nested db() call would deadlock while the advance holds the lock).
export async function driftMarkets(worldId, hours, q) {
  const query = q || (async (t, p) => (await db()).query(t, p));
  const rows = (await query('SELECT commodity, price_usd FROM world_markets WHERE world_id=$1', [worldId])).rows;
  for (const r of rows) {
    const change = (Math.random() - 0.5) * 1.2 * Math.min(3, Math.max(0.2, hours / 24));
    const next = Math.max(1, Number(r.price_usd) * (1 + change / 100));
    await query('UPDATE world_markets SET price_usd=$3, change_pct=$4, updated_at=now() WHERE world_id=$1 AND commodity=$2',
      [worldId, r.commodity, Math.round(next * 100) / 100, Math.round(change * 100) / 100]);
  }
}

// ── إجراءات دبلوماسية أعمق (المرحلة F) ─────────────────────────────────────
export const DIPLO_ACTIONS = [
  { id: 'summit', label_ar: 'دعوة لقمة', cost_egp: 0, hint: 'بتقلل التوتر لو الطرف التاني متقبل' },
  { id: 'summon', label_ar: 'استدعاء السفير', cost_egp: 0, hint: 'بتبعت رسالة حازمة — ممكن تزود التوتر' },
  { id: 'aid', label_ar: 'حزمة مساعدات', cost_egp: 2e9, hint: 'بتحسن العلاقات بسرعة ومكلفة' },
  { id: 'sanction', label_ar: 'عقوبات', cost_egp: 0, hint: 'بترفع التوتر وبتأثر على التجارة' },
  { id: 'treaty', label_ar: 'معاهدة صداقة', cost_egp: 0, hint: 'محتاجة توتر منخفض' },
];

export async function diplomaticAct(worldId, countryId, action) {
  const d = await db();
  const meta = DIPLO_ACTIONS.find((a) => a.id === action);
  if (!meta) throw new Error('unknown action');
  const c = (await d.query(
    `SELECT c.name_ar, c.is_egypt, cs.tension_with_egypt AS tension, cs.relation_label, cs.stability
     FROM countries c JOIN country_state cs ON cs.country_id=c.id AND cs.world_id=$1 WHERE c.id=$2`, [worldId, countryId])).rows[0];
  if (!c) throw new Error('country not found');
  if (c.is_egypt) throw new Error('لا يمكن تنفيذ إجراء دبلوماسي مع مصر نفسها');

  const tension = Number(c.tension || 0);
  let delta = 0, result = '';
  switch (action) {
    case 'summit': {
      const ok = Math.random() < Math.max(0.15, 0.9 - tension / 100);
      delta = ok ? -6 : 3;
      result = ok
        ? `${c.name_ar} وافقت على قمة ثنائية، والتوتر انخفض.`
        : `${c.name_ar} اعتذرت عن القمة في الوقت الحالي، والرسالة وصلت بارتياح محدود.`;
      break;
    }
    case 'summon': {
      const backsDown = Math.random() < Math.max(0.1, 0.55 - tension / 200);
      delta = backsDown ? -4 : 4;
      result = backsDown
        ? `سفير ${c.name_ar} اتستدعى، والطرف التاني قدّر الموقف وخفف لهجته.`
        : `سفير ${c.name_ar} اتستدعى، وردّوا ببيان حاد — التوتر زاد.`;
      break;
    }
    case 'aid': {
      delta = -10;
      await d.query('UPDATE egypt_state SET budget_expense = budget_expense + $2 WHERE world_id=$1', [worldId, meta.cost_egp]);
      result = `حزمة مساعدات بمبلغ ${Math.round(meta.cost_egp / 1e9)} مليار جنيه اتقدمت لـ${c.name_ar}، والعلاقات اتحسنت بشكل واضح.`;
      break;
    }
    case 'sanction': {
      delta = 12;
      result = `عقوبات اقتصادية اتفرضت على ${c.name_ar} — التوتر ارتفع بشكل حاد.`;
      break;
    }
    case 'treaty': {
      if (tension > 45) {
        result = `${c.name_ar} رفضت توقيع معاهدة صداقة والتوتر عند ${Math.round(tension)} — لازم تهدئة الأول.`;
        delta = 1;
      } else {
        delta = -12;
        result = `معاهدة صداقة اتوقعت مع ${c.name_ar}، والعلاقات دخلت مرحلة جديدة.`;
      }
      break;
    }
    default: throw new Error('unknown action');
  }

  const next = Math.max(0, Math.min(100, tension + delta));
  const label = next < 20 ? 'تحالف قوي' : next < 40 ? 'تعاون' : next < 60 ? 'علاقات عادية' : next < 80 ? 'توتر' : 'عداء';
  await d.query(
    `UPDATE country_state SET tension_with_egypt=$3, relation_label=$4, updated_at=now() WHERE world_id=$1 AND country_id=$2`,
    [worldId, countryId, next, label]);
  await d.query(
    `INSERT INTO diplomatic_actions (world_id,country_id,action,note_ar,result_ar) VALUES ($1,$2,$3,$4,$5)`,
    [worldId, countryId, action, meta.label_ar, result]);
  await d.query(
    `INSERT INTO events (world_id,occurred_at,category,severity,title_ar,body_ar,place_ar,country_id,status,actions,meta,source_kind)
     VALUES ($1,now(),'international',$2,$3,$4,'خارجي',$5,'open','[]'::jsonb,$6,'presidential_order')`,
    [worldId, Math.abs(delta) >= 8 ? 'high' : 'medium', `${meta.label_ar}: ${c.name_ar}`, result, countryId,
     JSON.stringify({ action, tension_before: tension, tension_after: next })]);
  await d.query(
    `INSERT INTO notifications (world_id,event_id,level,title_ar,body_ar)
     SELECT $1, id, $2, $3, $4 FROM events WHERE world_id=$1 ORDER BY id DESC LIMIT 1`,
    [worldId, Math.abs(delta) >= 8 ? 'medium' : 'low', `${meta.label_ar}: ${c.name_ar}`, result]);
  await d.query(
    `INSERT INTO media_posts (world_id,outlet,tone,headline_ar,body_ar) VALUES ($1,$2,$3,$4,$5)`,
    [worldId, 'وكالة أنباء الشرق الأوسط', delta < 0 ? 'positive' : delta > 6 ? 'hostile' : 'neutral',
     `${meta.label_ar} مع ${c.name_ar}`, result]);
  return { country: c.name_ar, action, result, tension_before: tension, tension_after: next, label };
}

export async function countryDiplomacy(worldId, countryId) {
  const d = await db();
  const actions = (await d.query(
    `SELECT id, action, note_ar, result_ar, created_at FROM diplomatic_actions WHERE world_id=$1 AND country_id=$2 ORDER BY created_at DESC LIMIT 10`,
    [worldId, countryId])).rows;
  const agreements = (await d.query(
    `SELECT id, kind, title_ar, status, created_at FROM agreements WHERE world_id=$1 AND country_id=$2 ORDER BY created_at DESC LIMIT 10`,
    [worldId, countryId])).rows;
  const st = (await d.query('SELECT tension_with_egypt AS tension, relation_label FROM country_state WHERE world_id=$1 AND country_id=$2',
    [worldId, countryId])).rows[0] || {};
  return { actions, agreements, tension: st.tension, relation_label: st.relation_label, options: DIPLO_ACTIONS };
}
