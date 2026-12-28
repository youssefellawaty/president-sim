// المؤسسة الرئاسية: رئيس المكتب، المستشارون، السكرتارية — ومريم كمبادرة وذاكرة وملفات.
import { db } from './db.mjs';

const STAFF = [
  { name: 'طارق شكري', role: 'رئيس مكتب رئيس الجمهورية', office: 'مكتب الرئيس', kind: 'chief_of_staff', traits: { style: 'منظم، حاسم، بيختصر' } },
  { name: 'هالة منصور', role: 'مستشار الأمن القومي', office: 'مجلس الأمن القومي', kind: 'adviser', traits: { style: 'حذر، بيوزن العواقب' } },
  { name: 'عمر الشاذلي', role: 'مستشار الشؤون الاقتصادية', office: 'المجلس الاقتصادي', kind: 'adviser', traits: { style: 'أرقام أولًا، بيكره الوعود' } },
  { name: 'نيفين عبد الرحمن', role: 'مستشار الشؤون القانونية والدستورية', office: 'الإدارة القانونية', kind: 'adviser', traits: { style: 'دقيق في الصياغة' } },
  { name: 'كريم الديب', role: 'مستشار الإعلام والتواصل', office: 'المكتب الإعلامي', kind: 'adviser', traits: { style: 'سريع البديهة، بيراقب الرأي العام' } },
  { name: 'سلمى فتحي', role: 'مستشار الشؤون الخارجية', office: 'مكتب الخارجية', kind: 'adviser', traits: { style: 'دبلوماسي، بيقيس النوايا' } },
  { name: 'أمينة سليم', role: 'مدير السكرتارية الرئاسية', office: 'السكرتارية', kind: 'secretariat', traits: { style: 'بتنظم المواعيد بدقة' } },
  { name: 'محمود عادل', role: 'مسؤول المراسم والاتصالات', office: 'السكرتارية', kind: 'secretariat', traits: { style: 'مهتم بالتفاصيل والبروتوكول' } },
];

export async function seedInstitution(worldId) {
  const d = await db();
  const have = (await d.query("SELECT count(*)::int AS n FROM officials WHERE world_id=$1 AND role_kind IN ('chief_of_staff','adviser','secretariat')", [worldId])).rows[0].n;
  if (have > 0) return { created: 0 };
  for (const s of STAFF) {
    await d.query(
      `INSERT INTO officials (world_id,name,role_ar,office_ar,traits,role_kind) VALUES ($1,$2,$3,$4,$5,$6)`,
      [worldId, s.name, s.role, s.office, JSON.stringify(s.traits), s.kind]);
  }
  return { created: STAFF.length };
}

// مريم تقترح مبادرة واحدة محددة لما تلاقي حاجة محتاجة قرار. القواعد بس — مفيش أرقام مخترعة.
export async function generateInitiatives(worldId) {
  const d = await db();
  const pending = (await d.query(
    "SELECT title_ar FROM initiatives WHERE world_id=$1 AND created_at > now() - interval '7 days'", [worldId])).rows.map((r) => r.title_ar);
  const pendingCount = (await d.query("SELECT count(*)::int AS n FROM initiatives WHERE world_id=$1 AND status='pending'", [worldId])).rows[0].n;
  const have = new Set(pending);
  if (pendingCount >= 3) return { created: 0 };

  const ideas = [];

  const worst = (await d.query(
    `SELECT m.name_ar, ms.performance FROM ministries m JOIN ministry_state ms ON ms.ministry_id=m.id AND ms.world_id=$1
     ORDER BY ms.performance ASC LIMIT 1`, [worldId])).rows[0];
  if (worst && Number(worst.performance) < 55) {
    ideas.push({
      kind: 'ministry',
      title_ar: `خطة تحسين أداء ${worst.name_ar}`,
      body_ar: `أداء الوزارة عند ${Math.round(worst.performance)}% — أقل وزارة في الحكومة. أقترح جلسة عمل مع الوزير ومراجعة الميزانية المنفذة قبل نهاية الأسبوع.`,
    });
  }

  const late = (await d.query(
    `SELECT name_ar, progress, due_at FROM projects WHERE world_id=$1 AND due_at IS NOT NULL AND due_at < now() AND progress < 90
     ORDER BY due_at ASC LIMIT 1`, [worldId])).rows[0];
  if (late) {
    ideas.push({
      kind: 'project',
      title_ar: `تسريع مشروع: ${late.name_ar}`,
      body_ar: `المشروع متأخر عن موعده وتقدمه ${Math.round(late.progress)}%. أقترح زيارة ميدانية أو توجيه لرئيس الوزراء بجدول زمني جديد.`,
    });
  }

  const tense = (await d.query(
    `SELECT c.name_ar, cs.tension_with_egypt AS tension FROM countries c JOIN country_state cs ON cs.country_id=c.id AND cs.world_id=$1
     WHERE cs.tension_with_egypt >= 65 ORDER BY cs.tension_with_egypt DESC LIMIT 1`, [worldId])).rows[0];
  if (tense) {
    ideas.push({
      kind: 'diplomacy',
      title_ar: `مبادرة تهدئة مع ${tense.name_ar}`,
      body_ar: `التوتر مع ${tense.name_ar} عند ${Math.round(tense.tension)}. أقترح اتصال دبلوماسي أو مبعوث خاص قبل ما الموضوع يتصاعد.`,
    });
  }

  const crisis = (await d.query(
    `SELECT id, title_ar FROM events WHERE world_id=$1 AND severity IN ('high','critical') AND occurred_at > now() - interval '3 days'
     ORDER BY occurred_at DESC LIMIT 1`, [worldId])).rows[0];
  if (crisis) {
    ideas.push({
      kind: 'crisis',
      title_ar: `متابعة: ${crisis.title_ar}`,
      body_ar: 'حدث كبير خلال آخر ٣ أيام ولسه محتاج قرار رئاسي واضح. أقترح نثبته في جدول اليوم.',
    });
  }

  // طلبات المحافظين: محافظة رضاها ضعيف أو مشروع متعطل فيها بيطلب تدخل الرئيس.
  const gov = (await d.query(
    `SELECT g.name_ar, gs.satisfaction FROM governorates g JOIN governorate_state gs ON gs.governorate_id=g.id AND gs.world_id=$1
     ORDER BY gs.satisfaction ASC LIMIT 1`, [worldId])).rows[0];
  if (gov && Number(gov.satisfaction) < 55) {
    ideas.push({
      kind: 'governorate',
      source: 'governor',
      title_ar: `طلب محافظ ${gov.name_ar}`,
      body_ar: `رضا المواطنين في المحافظة عند ${Math.round(gov.satisfaction)}%. المحافظ بيطلب جلسة مع حضرتك لمراجعة المشروعات المتعطلة والميزانية.`,
    });
  }

  let created = 0;
  for (const idea of ideas) {
    if (have.has(idea.title_ar)) continue;
    if (pendingCount + created >= 3) break;
    await d.query(
      'INSERT INTO initiatives (world_id,title_ar,body_ar,kind,source) VALUES ($1,$2,$3,$4,$5)',
      [worldId, idea.title_ar, idea.body_ar, idea.kind, idea.source || 'mariam']);
    created += 1;
  }
  return { created };
}

export async function decideInitiative(worldId, id, action) {
  const d = await db();
  const row = (await d.query('SELECT * FROM initiatives WHERE id=$1 AND world_id=$2', [id, worldId])).rows[0];
  if (!row) return { error: 'not_found' };
  if (row.status !== 'pending') return { initiative: row, already: true };
  const status = action === 'accept' ? 'accepted' : 'dismissed';
  await d.query('UPDATE initiatives SET status=$2, decided_at=now() WHERE id=$1', [id, status]);
  if (status === 'accepted') {
    await d.query(
      `INSERT INTO decisions (world_id,title_ar,description_ar,cost_egp,status,started_at)
       VALUES ($1,$2,$3,NULL,'executing',now())`,
      [worldId, row.title_ar, row.body_ar]);
    await d.query(
      `INSERT INTO documents (world_id,title_ar,body_ar,kind,ref_type,ref_id) VALUES ($1,$2,$3,'decision','initiative',$4)`,
      [worldId, 'قرار رئاسي: ' + row.title_ar, row.body_ar, String(id)]);
    await d.query(
      `INSERT INTO notifications (world_id,level,title_ar,body_ar) VALUES ($1,'info',$2,$3)`,
      [worldId, 'تم اعتماد: ' + row.title_ar, 'سجلت القرار في الملفات ووجهته للتنفيذ.']);
  }
  return { initiative: { ...row, status } };
}
