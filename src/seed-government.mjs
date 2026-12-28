// Ministries, ministers and starting projects. Names are fictional characters inside the simulation.
import { db } from './db.mjs';
import { getWorld } from './sim/engine.mjs';
import { makeRng, hashString } from './sim/rng.mjs';

const MINISTRIES = [
  ['finance', 'وزارة المالية', 'الموازنة والإيرادات والدين', 0.09, 92000, 'العجز كنسبة من الناتج'],
  ['foreign', 'وزارة الخارجية', 'الدبلوماسية والعلاقات الدولية', 0.012, 21000, 'عدد الاتفاقيات النشطة'],
  ['defense', 'وزارة الدفاع', 'الدفاع والأمن القومي', 0.055, 430000, 'الجاهزية'],
  ['interior', 'وزارة الداخلية', 'الأمن الداخلي والشرطة', 0.038, 520000, 'معدل الجريمة'],
  ['health', 'وزارة الصحة', 'الصحة والمستشفيات', 0.055, 610000, 'نصيب الفرد من الإنفاق الصحي'],
  ['education', 'وزارة التربية والتعليم', 'التعليم قبل الجامعي', 0.075, 2100000, 'كثافة الفصول'],
  ['highered', 'وزارة التعليم العالي', 'الجامعات والبحث العلمي', 0.028, 380000, 'نسبة الالتحاق الجامعي'],
  ['transport', 'وزارة النقل', 'الطرق والسكك والموانئ', 0.042, 260000, 'حالة شبكة الطرق'],
  ['housing', 'وزارة الإسكان', 'الإسكان والمرافق', 0.035, 180000, 'وحدات الإسكان المنفذة'],
  ['electricity', 'وزارة الكهرباء والطاقة', 'الكهرباء والطاقة المتجددة', 0.03, 190000, 'ساعات انقطاع الكهرباء'],
  ['petroleum', 'وزارة البترول', 'البترول والغاز', 0.02, 95000, 'إنتاج الغاز'],
  ['agriculture', 'وزارة الزراعة', 'الزراعة والأمن الغذائي', 0.018, 240000, 'الاكتفاء من القمح'],
  ['industry', 'وزارة الصناعة', 'الصناعة والتصدير', 0.022, 150000, 'نمو الصادرات الصناعية'],
  ['investment', 'وزارة الاستثمار', 'الاستثمار الأجنبي والمحلي', 0.011, 24000, 'تدفقات الاستثمار الأجنبي'],
  ['communications', 'وزارة الاتصالات', 'الاتصالات والتحول الرقمي', 0.014, 76000, 'سرعة الإنترنت'],
  ['social', 'وزارة التضامن الاجتماعي', 'الرعاية الاجتماعية والدعم', 0.048, 130000, 'تغطية برامج الدعم'],
  ['environment', 'وزارة البيئة', 'البيئة والتغير المناخي', 0.006, 28000, 'جودة الهواء'],
  ['tourism', 'وزارة السياحة', 'السياحة والآثار', 0.009, 41000, 'عدد الليالي السياحية'],
  ['culture', 'وزارة الثقافة', 'الثقافة والفنون', 0.005, 52000, 'الأنشطة الثقافية'],
  ['youth', 'وزارة الشباب والرياضة', 'الشباب والرياضة', 0.007, 61000, 'مراكز الشباب'],
  ['supply', 'وزارة التموين', 'التموين والسلع الأساسية', 0.026, 110000, 'توفير السلع'],
  ['water', 'وزارة الموارد المائية والري', 'المياه والري', 0.01, 68000, 'حصاد المياه'],
  ['labour', 'وزارة العمل', 'العمل والقوى العاملة', 0.008, 47000, 'معدل البطالة'],
  ['localdev', 'وزارة التنمية المحلية', 'المحافظات والإدارة المحلية', 0.015, 90000, 'أداء المحافظات'],
];

const FIRST = ['كريم', 'هشام', 'سامي', 'منى', 'نيفين', 'عمرو', 'طارق', 'رانيا', 'أشرف', 'هدى', 'شريف', 'مصطفى', 'داليا', 'إيهاب', 'ياسمين', 'محمد', 'سلمى', 'أنس', 'نادية', 'وليد', 'غادة', 'رامي'];
const LAST = ['الشاذلي', 'عبد الحميد', 'النجار', 'سليمان', 'الفقي', 'البدري', 'حسين', 'الشرقاوي', 'مهران', 'زكي', 'الشامي', 'رضوان', 'الديب', 'قنديل', 'عوض', 'الجندي', 'الطحاوي', 'منصور', 'حجازي', 'الليثي', 'بدر', 'الشريف'];

const PROJECT_TEMPLATES = [
  ['تطوير مستشفى {gov} العام', 'health'], ['إنشاء {n} مدرسة جديدة في {gov}', 'education'],
  ['توسعة محطة مياه {gov}', 'water'], ['رصف وتطوير طرق {gov}', 'transport'],
  ['مجمع صناعي جديد في {gov}', 'industry'], ['تطوير شبكة الكهرباء في {gov}', 'electricity'],
  ['وحدات إسكان اجتماعي في {gov}', 'housing'], ['تطوير ميناء سياحي في {gov}', 'tourism'],
  ['مركز تكنولوجيا في {gov}', 'communications'], ['تأهيل الترع في {gov}', 'water'],
];

export async function seedGovernment() {
  const d = await db();
  const w = await getWorld();
  const rnd = makeRng(hashString(`gov-seed:${w.seed}`));
  const egy = (await d.query('SELECT gdp_usd, budget_expense FROM egypt_state WHERE world_id=$1', [w.id])).rows[0];
  const totalBudget = Number(egy.budget_expense || Number(egy.gdp_usd) * 0.27);

  for (const [id, name, portfolio, share, employees, kpi] of MINISTRIES) {
    await d.query(
      `INSERT INTO ministries (id,name_ar,portfolio_ar,share_of_budget,employees,kpi_ar) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (id) DO UPDATE SET name_ar=EXCLUDED.name_ar, share_of_budget=EXCLUDED.share_of_budget`,
      [id, name, portfolio, share, employees, kpi],
    );
    const exists = (await d.query('SELECT 1 FROM ministry_state WHERE world_id=$1 AND ministry_id=$2', [w.id, id])).rows[0];
    if (!exists) {
      const minister = `${FIRST[Math.floor(rnd() * FIRST.length)]} ${LAST[Math.floor(rnd() * LAST.length)]}`;
      await d.query(
        `INSERT INTO ministry_state (world_id,ministry_id,minister_name,performance,budget_egp,spent_egp,satisfaction,issues,updated_at)
         VALUES ($1,$2,$3,$4,$5,0,$6,'[]'::jsonb,now())`,
        [w.id, id, minister, Math.round((50 + rnd() * 30) * 10) / 10, Math.round(totalBudget * share), Math.round((50 + rnd() * 30) * 10) / 10],
      );
      await d.query(
        `INSERT INTO officials (world_id,name,role_ar,office_ar,ministry_id,traits) VALUES ($1,$2,$3,$4,$5,$6)`,
        [w.id, minister, 'وزير', name, id, JSON.stringify({ style: rnd() > 0.5 ? 'صارم' : 'توافقي', loyalty: Math.round(50 + rnd() * 40) })],
      );
    }
  }

  const pmExists = (await d.query("SELECT 1 FROM officials WHERE world_id=$1 AND role_ar='رئيس الوزراء'", [w.id])).rows[0];
  if (!pmExists) {
    await d.query(
      `INSERT INTO officials (world_id,name,role_ar,office_ar,traits) VALUES ($1,$2,'رئيس الوزراء','رئاسة مجلس الوزراء',$3)`,
      [w.id, `${FIRST[Math.floor(rnd() * FIRST.length)]} ${LAST[Math.floor(rnd() * LAST.length)]}`, JSON.stringify({ style: 'تكنوقراط', loyalty: 80 })],
    );
  }

  const govs = (await d.query('SELECT id, name_ar FROM governorates')).rows;
  const projCount = (await d.query('SELECT count(*)::int n FROM projects WHERE world_id=$1', [w.id])).rows[0].n;
  if (projCount === 0) {
    for (let i = 0; i < 24; i++) {
      const [tpl, ministry] = PROJECT_TEMPLATES[Math.floor(rnd() * PROJECT_TEMPLATES.length)];
      const g = govs[Math.floor(rnd() * govs.length)];
      const name = tpl.replaceAll('{gov}', g.name_ar).replaceAll('{n}', String(2 + Math.floor(rnd() * 6)));
      const cost = Math.round((80 + rnd() * 900) * 1e6);
      const days = 60 + Math.floor(rnd() * 500);
      const started = new Date(Date.now() - Math.floor(rnd() * 200) * 86400000);
      const due = new Date(started.getTime() + days * 86400000);
      const progress = Math.min(95, Math.max(2, Math.round(((Date.now() - started.getTime()) / (due.getTime() - started.getTime())) * 100)));
      await d.query(
        `INSERT INTO projects (world_id,name_ar,ministry_id,governorate_id,cost_egp,spent_egp,progress,started_at,due_at,status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'running')`,
        [w.id, name, ministry, g.id, cost, Math.round(cost * (progress / 100) * 0.9), progress, started.toISOString(), due.toISOString()],
      );
    }
  }
  const counts = (await d.query(
    `SELECT (SELECT count(*)::int FROM ministries) m, (SELECT count(*)::int FROM ministry_state WHERE world_id=$1) ms,
            (SELECT count(*)::int FROM projects WHERE world_id=$1) p`, [w.id])).rows[0];
  return counts;
}

if (process.argv[1] && process.argv[1].endsWith('seed-government.mjs')) {
  seedGovernment().then(async (r) => { console.log(r); const d = await db(); await d.close(); }).catch((e) => { console.error(e); process.exit(1); });
}
