// بيانات كفر الشيخ: المراكز العشرة (حدود حقيقية من geoBoundaries) والقرى (من OpenStreetMap).
import fs from 'node:fs';
import { db } from '../db.mjs';

const MARKAZ = JSON.parse(fs.readFileSync('public/data/kfs-markaz.geojson', 'utf8'));
const VILLAGES = JSON.parse(fs.readFileSync('public/data/kfs-villages.json', 'utf8'));

// تقديرات سكانية للعب (معلّمة كتقدير في الواجهة) — تقديرات توزيع، مش إحصاء رسمي.
const POP = {
  kafr_alshaykh: 620000, disuq: 480000, qillin: 300000, biyalu: 290000, al_hamul: 320000,
  fuwwa: 260000, sidi_salim: 380000, mitubas: 300000, burullus: 220000, riyad: 230000,
};

export async function seedGovernorate(worldId) {
  const d = await db();
  const have = (await d.query('SELECT count(*)::int AS n FROM gov_centers')).rows[0].n;
  if (have === 0) {
    for (const f of MARKAZ.features) {
      const p = f.properties;
      await d.query(
        `INSERT INTO gov_centers (id,name_ar,name_en,population,updated_at) VALUES ($1,$2,$3,$4,now())
         ON CONFLICT (id) DO NOTHING`,
        [p.id, p.name_ar, p.name_en, POP[p.id] || 250000]);
    }
  }
  // تباين مؤشرات المراكز (ثابت ومبني على حجم المركز) — مش أرقام عشوائية.
  const seeded = (await d.query('SELECT count(*)::int AS n FROM gov_centers WHERE services <> 55')).rows[0].n;
  if (seeded === 0) {
    const centers = (await d.query('SELECT id, population FROM gov_centers ORDER BY population DESC')).rows;
    let i = 0;
    for (const c of centers) {
      const v = (await d.query('SELECT count(*)::int AS n FROM gov_villages WHERE center_id=$1', [c.id])).rows[0].n;
      const base = 68 - i * 2.6;
      const bump = (n) => Math.max(30, Math.min(88, Math.round(base + n)));
      const isCapital = c.id === 'kafr_al_shaykh';
      await d.query(
        `UPDATE gov_centers SET services=$2, roads=$3, education=$4, health=$5, cleanliness=$6, jobs=$7, updated_at=now() WHERE id=$1`,
        [c.id, isCapital ? 74 : bump(v * 0.35), isCapital ? 70 : bump(-3), isCapital ? 72 : bump(1),
         isCapital ? 68 : bump(-5), isCapital ? 66 : bump(2), isCapital ? 60 : bump(-8)]);
      i += 1;
    }
  }
  const vHave = (await d.query('SELECT count(*)::int AS n FROM gov_villages')).rows[0].n;
  if (vHave === 0 && VILLAGES.length) {
    const centers = (await d.query('SELECT id FROM gov_centers')).rows;
    const geo = new Map();
    for (const f of MARKAZ.features) {
      const pts = [];
      const g = f.geometry;
      const push = (c) => pts.push(c);
      if (g.type === 'Polygon') g.coordinates.forEach((r) => r.forEach(push));
      else g.coordinates.forEach((poly) => poly.forEach((r) => r.forEach(push)));
      geo.set(f.properties.id, {
        cx: pts.reduce((a, p) => a + p[0], 0) / pts.length,
        cy: pts.reduce((a, p) => a + p[1], 0) / pts.length,
      });
    }
    for (const v of VILLAGES) {
      if (!v.lat || !v.lon) continue;
      let best = null, bestD = Infinity;
      for (const c of centers) {
        const g = geo.get(c.id);
        if (!g) continue;
        const dist = Math.hypot(g.cx - v.lon, g.cy - v.lat);
        if (dist < bestD) { bestD = dist; best = c.id; }
      }
      if (!best) continue;
      await d.query(
        `INSERT INTO gov_villages (center_id,name_ar,name_en,lat,lon,kind) VALUES ($1,$2,$3,$4,$5,$6)`,
        [best, v.name_ar, v.name_en, v.lat, v.lon, v.kind]);
    }
  }
  await d.query(`INSERT INTO gov_state (world_id,updated_at) VALUES ($1,now()) ON CONFLICT (world_id) DO NOTHING`, [worldId]);
  const c = (await d.query('SELECT count(*)::int AS n FROM gov_centers')).rows[0].n;
  const v = (await d.query('SELECT count(*)::int AS n FROM gov_villages')).rows[0].n;
  return { centers: c, villages: v };
}

export const PROJECT_TYPES = [
  { id: 'hospital_general', sector: 'health', name_ar: 'مستشفى عام', cost: 480000000, days: 540, jobs: 420 },
  { id: 'hospital_central', sector: 'health', name_ar: 'مستشفى مركزي', cost: 260000000, days: 420, jobs: 260 },
  { id: 'health_unit', sector: 'health', name_ar: 'وحدة صحية', cost: 22000000, days: 150, jobs: 42 },
  { id: 'medical_center', sector: 'health', name_ar: 'مركز طبي متخصص', cost: 95000000, days: 240, jobs: 120 },
  { id: 'ambulance', sector: 'health', name_ar: 'مركز إسعاف', cost: 14000000, days: 90, jobs: 30 },
  { id: 'school_primary', sector: 'education', name_ar: 'مدرسة ابتدائية', cost: 32000000, days: 180, jobs: 65 },
  { id: 'school_prep', sector: 'education', name_ar: 'مدرسة إعدادية', cost: 40000000, days: 210, jobs: 75 },
  { id: 'school_secondary', sector: 'education', name_ar: 'مدرسة ثانوية', cost: 52000000, days: 240, jobs: 85 },
  { id: 'school_technical', sector: 'education', name_ar: 'مدرسة فنية', cost: 68000000, days: 300, jobs: 110 },
  { id: 'vocational', sector: 'education', name_ar: 'مركز تدريب مهني', cost: 18000000, days: 120, jobs: 45 },
  { id: 'road_new', sector: 'roads', name_ar: 'طريق جديد', cost: 60000000, days: 180, jobs: 90 },
  { id: 'road_pave', sector: 'roads', name_ar: 'رصف طريق', cost: 26000000, days: 90, jobs: 55 },
  { id: 'road_wide', sector: 'roads', name_ar: 'توسعة طريق', cost: 42000000, days: 120, jobs: 70 },
  { id: 'bridge', sector: 'roads', name_ar: 'كوبري', cost: 120000000, days: 360, jobs: 150 },
  { id: 'bus_station', sector: 'roads', name_ar: 'موقف سيارات', cost: 22000000, days: 120, jobs: 40 },
  { id: 'factory', sector: 'industry', name_ar: 'مصنع', cost: 150000000, days: 330, jobs: 260 },
  { id: 'industrial_zone', sector: 'industry', name_ar: 'منطقة صناعية', cost: 520000000, days: 600, jobs: 1800 },
  { id: 'logistics', sector: 'industry', name_ar: 'منطقة لوجستية', cost: 300000000, days: 420, jobs: 700 },
  { id: 'food_cluster', sector: 'industry', name_ar: 'مجمع صناعات غذائية', cost: 240000000, days: 380, jobs: 520 },
  { id: 'irrigation', sector: 'agriculture', name_ar: 'تطوير منظومة ري', cost: 85000000, days: 240, jobs: 130 },
  { id: 'agri_center', sector: 'agriculture', name_ar: 'مركز تجميع محاصيل', cost: 30000000, days: 150, jobs: 70 },
  { id: 'fish_farm', sector: 'agriculture', name_ar: 'مشروع استزراع سمكي', cost: 55000000, days: 210, jobs: 110 },
  { id: 'housing_zone', sector: 'housing', name_ar: 'منطقة سكنية', cost: 380000000, days: 480, jobs: 900 },
  { id: 'housing_units', sector: 'housing', name_ar: 'وحدات سكنية', cost: 160000000, days: 330, jobs: 380 },
  { id: 'market', sector: 'housing', name_ar: 'سوق تجاري', cost: 45000000, days: 180, jobs: 160 },
  { id: 'park', sector: 'services', name_ar: 'حديقة عامة', cost: 12000000, days: 90, jobs: 25 },
  { id: 'youth_center', sector: 'services', name_ar: 'مركز شباب', cost: 18000000, days: 120, jobs: 35 },
  { id: 'culture_center', sector: 'services', name_ar: 'مركز ثقافي', cost: 24000000, days: 150, jobs: 40 },
  { id: 'water_network', sector: 'services', name_ar: 'تطوير شبكة مياه', cost: 70000000, days: 210, jobs: 120 },
  { id: 'sanitation', sector: 'services', name_ar: 'تطوير شبكة صرف', cost: 110000000, days: 300, jobs: 180 },
  { id: 'lighting', sector: 'services', name_ar: 'تحسين الإنارة', cost: 15000000, days: 75, jobs: 30 },
  { id: 'cleanliness', sector: 'services', name_ar: 'تطوير النظافة', cost: 20000000, days: 90, jobs: 60 },
  { id: 'coastal', sector: 'coast', name_ar: 'تطوير مناطق ساحلية', cost: 95000000, days: 300, jobs: 140 },
  { id: 'burullus_env', sector: 'coast', name_ar: 'حماية بيئة البرلس', cost: 65000000, days: 270, jobs: 90 },
];

// مشكلات مبدئية من بيانات المراكز نفسها (أضعف مؤشر في كل مركز).
export async function ensureIssues(worldId) {
  const d = await db();
  const open = (await d.query("SELECT count(*)::int AS n FROM gov_issues WHERE status='open'")).rows[0].n;
  if (open > 0) return { created: 0 };
  const centers = (await d.query('SELECT * FROM gov_centers ORDER BY population DESC LIMIT 8')).rows;
  const KIND = {
    health: ['نقص في الخدمات الصحية', 24000000],
    education: ['مدارس مزدحمة تحتاج فصول جديدة', 32000000],
    roads: ['طرق داخلية تحتاج رصف', 26000000],
    cleanliness: ['تراكم قمامة وضعف النظافة', 20000000],
    services: ['ضعف الإنارة والمياه', 18000000],
  };
  let created = 0;
  let i = 0;
  for (const c of centers) {
    const scores = [['health', Number(c.health)], ['education', Number(c.education)], ['roads', Number(c.roads)], ['cleanliness', Number(c.cleanliness)], ['services', Number(c.services)]];
    scores.sort((a, b) => a[1] - b[1]);
    // تنويع: بنختار من أضعف مؤشرين بالتبادل عشان المشكلات متبقاش كلها نفس النوع
    const [kind] = scores[i % 2];
    const v = (await d.query('SELECT id, name_ar FROM gov_villages WHERE center_id=$1 ORDER BY id LIMIT 1 OFFSET 1', [c.id])).rows[0];
    const [text, cost] = KIND[kind];
    await d.query(
      `INSERT INTO gov_issues (center_id,village_id,kind,text_ar,priority,beneficiaries,cost)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [c.id, v ? v.id : null, kind, `${text} في ${v ? v.name_ar : c.name_ar}`,
       Number(c.population) > 400000 ? 1 : 2, Math.round(Number(c.population) * 0.08), cost]);
    created += 1;
    i += 1;
  }
  return { created };
}

// المسؤولون: السكرتير العام + رؤساء المراكز + مسؤولو القطاعات (أسماء خيالية).
const OFFICIALS = [
  { name: 'محمود الشرقاوي', role: 'السكرتير العام للمحافظة', scope: 'governorate', perf: 72 },
  { name: 'هشام الديب', role: 'مسؤول التخطيط والمتابعة', scope: 'planning', perf: 68 },
  { name: 'سامية عبد الله', role: 'وكيل وزارة الصحة', scope: 'health', perf: 64 },
  { name: 'أيمن فتحي', role: 'وكيل وزارة التربية والتعليم', scope: 'education', perf: 61 },
  { name: 'رجب السيد', role: 'مدير مديرية الطرق والنقل', scope: 'roads', perf: 58 },
  { name: 'نادية القصبي', role: 'مسؤول الاستثمار والمشروعات', scope: 'investment', perf: 70 },
  { name: 'عصام حجازي', role: 'مسؤول النظافة والبيئة', scope: 'cleanliness', perf: 55 },
];

export async function seedOfficials(worldId) {
  const d = await db();
  const have = (await d.query('SELECT count(*)::int AS n FROM gov_officials')).rows[0].n;
  if (have > 0) return { created: 0 };
  for (const o of OFFICIALS) {
    await d.query('INSERT INTO gov_officials (name,role_ar,scope,performance) VALUES ($1,$2,$3,$4)', [o.name, o.role, o.scope, o.perf]);
  }
  const centers = (await d.query('SELECT id, name_ar FROM gov_centers ORDER BY population DESC')).rows;
  let i = 0;
  for (const c of centers) {
    await d.query('INSERT INTO gov_officials (name,role_ar,scope,center_id,performance) VALUES ($1,$2,$3,$4,$5)',
      [`رئيس مركز ${c.name_ar}`, `رئيس مركز ${c.name_ar}`, 'center', c.id, 62 + (i % 5) * 3]);
    i += 1;
  }
  return { created: OFFICIALS.length + centers.length };
}
