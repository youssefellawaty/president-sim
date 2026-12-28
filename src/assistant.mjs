// الرئيس يكتب بالعربي الحر، والمساعد يحوّل الكلام إلى إجراء حقيقي داخل المحاكاة.
// Gemini يفهم اللغة فقط؛ كل رقم وقرار بيتنفذ بقواعد ثابتة على السيرفر.
import { db } from './db.mjs';
import { getWorld } from './sim/engine.mjs';
import { generate, worldContext, aiReady } from './ai.mjs';

const SECRETARY_SYSTEM = `أنت "مريم"، السكرتيرة الشخصية لرئيس جمهورية مصر العربية داخل لعبة محاكاة.
تتكلم بالعربية المصرية المهذبة، وكل رد لازم يبدأ أو يحتوي على «يا سيادة الرئيس» (لا تقل «يا فندم» ولا «حضرتك» بدلًا منها)، وردودك قصيرة (٢-٤ أسطر) وعملية ومكتملة. لا تخرج ردًا ناقصًا.
لا تخترع أرقامًا أبدًا: استخدم فقط الأرقام الموجودة في "بيانات الدولة" المرسلة لك.
لو الطلب يحتاج إجراءً، اقترحه في صيغة إجراء واضح، ولا تنفّذ شيئًا من عندك.`;

const INTENTS = ['ask_report', 'request_meeting', 'request_visit', 'direct_ministry', 'issue_statement', 'answer', 'talk_to_official'];

export async function parseIntent(text, ctx) {
  if (!(await aiReady())) return null;
  const prompt = `طلب الرئيس: """${text}"""

بيانات الدولة الحقيقية الآن (JSON):
${JSON.stringify(ctx).slice(0, 2500)}

حدد النية. أجب بـJSON فقط بالشكل:
{"intent":"ask_report|request_meeting|request_visit|direct_ministry|issue_statement|answer|talk_to_official",
 "ministry_id":"finance|foreign|defense|interior|health|education|highered|transport|housing|electricity|petroleum|agriculture|industry|investment|communications|social|environment|tourism|culture|youth|supply|water|labour|localdev" أو null,
 "official_name": "اسم الشخصية إن ذكرها" أو null,
 "when": "ISO datetime مقترح أو null",
 "title": "عنوان قصير للإجراء" أو null,
 "note": "ملاحظة قصيرة" أو null}`;
  try {
    const raw = await generate({ system: 'أنت محلل نوايا دقيق. ترد JSON فقط بدون أي شرح.', prompt, json: true, temperature: 0.2, maxTokens: 600 });
    const parsed = JSON.parse(raw);
    if (!INTENTS.includes(parsed.intent)) parsed.intent = 'answer';
    return parsed;
  } catch (e) {
    console.error('intent parse failed', e.message);
    return null;
  }
}

// Rule-based fallback so the assistant still works without an AI key.
export function ruleIntent(text) {
  const t = text.trim();
  const ministryMap = [
    ['مالية', 'finance'], ['خارجية', 'foreign'], ['دفاع', 'defense'], ['داخلية', 'interior'], ['صحة', 'health'],
    ['تعليم', 'education'], ['تعليم عالي', 'highered'], ['نقل', 'transport'], ['إسكان', 'housing'], ['كهرباء', 'electricity'],
    ['بترول', 'petroleum'], ['زراعة', 'agriculture'], ['صناعة', 'industry'], ['استثمار', 'investment'], ['اتصالات', 'communications'],
    ['تضامن', 'social'], ['بيئة', 'environment'], ['سياحة', 'tourism'], ['ثقافة', 'culture'], ['شباب', 'youth'],
    ['تموين', 'supply'], ['ري', 'water'], ['مياه', 'water'], ['عمل', 'labour'], ['تنمية محلية', 'localdev'],
  ];
  // «ري» appears inside «تقرير» — strip the word before matching ministry keywords.
  const probe = t.replace(/تقرير/g, ' ').replace(/تقارير/g, ' ');
  const ministry = ministryMap.find(([k]) => probe.includes(k))?.[1] || null;
  if (/تقرير|تقارير/.test(t)) return { intent: 'ask_report', ministry_id: ministry };
  if (/جدول|أجندة|اجندة|مواعيدي|مواعيد النهارده|عندي إيه|عندي ايه/.test(t)) return { intent: 'ask_agenda' };
  if (/آخر الأخبار|اخر الاخبار|التطورات|أخبار|اخبار|إيه الجديد|ايه الجديد/.test(t)) return { intent: 'ask_news' };
  if (/زيارة|أزور|ازور/.test(t)) return { intent: 'request_visit', ministry_id: ministry, note: t };
  if (/اجتماع|أقابل|اقابل|قابل|يجي|تعالي/.test(t)) return { intent: 'request_meeting', ministry_id: ministry, official_name: null, note: t };
  if (/بيان/.test(t)) return { intent: 'issue_statement', ministry_id: ministry, note: t };
  if (/وجّه|وجه|طلب من|اطلب من/.test(t)) return { intent: 'direct_ministry', ministry_id: ministry, note: t };
  return { intent: 'answer' };
}

async function ministryReport(worldId, ministryId) {
  const d = await db();
  const m = (await d.query(
    `SELECT m.name_ar, ms.minister_name, ms.performance, ms.budget_egp, ms.spent_egp, ms.satisfaction, m.kpi_ar
     FROM ministries m JOIN ministry_state ms ON ms.ministry_id=m.id AND ms.world_id=$1 WHERE m.id=$2`, [worldId, ministryId])).rows[0];
  if (!m) return null;
  return m;
}

export async function handleAssistantMessage(worldId, text, { channel = 'app' } = {}) {
  const d = await db();
  await d.query(`INSERT INTO conversations (world_id,channel,role,text_ar) VALUES ($1,$2,'user',$3)`, [worldId, channel, text]);
  const ctx = await worldContext(worldId);
  const parsed = (await parseIntent(text, ctx)) || ruleIntent(text);
  const reply = await respond(worldId, text, parsed, ctx);
  await d.query(`INSERT INTO conversations (world_id,channel,role,text_ar) VALUES ($1,$2,'assistant',$3)`, [worldId, channel, reply.text]);
  return { ...reply, parsed };
}

async function respond(worldId, text, parsed, ctx) {
  const d = await db();
  if (parsed.intent === 'ask_agenda') {
    const rows = await todaysAgenda(worldId);
    if (!rows.length) return { text: 'يا سيادة الرئيس، جدول النهارده فاضي — مفيش اجتماعات معتمدة. تحب أجهزلك واحد؟', kind: 'agenda' };
    const list = rows.slice(0, 4).map((m) => {
      const t = new Date(m.starts_at).toLocaleTimeString('ar-EG', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hour12: true });
      return `${t} — ${m.title_ar}`;
    }).join('\n');
    return { text: `يا سيادة الرئيس، جدول النهارده:\n${list}`, kind: 'agenda' };
  }
  if (parsed.intent === 'ask_news') {
    const evs = (await d.query(
      `SELECT title_ar, severity FROM events WHERE world_id=$1 ORDER BY occurred_at DESC LIMIT 3`, [worldId])).rows;
    if (!evs.length) return { text: 'يا سيادة الرئيس، مفيش مستجدات جديدة دلوقتي.', kind: 'news' };
    return { text: 'آخر المستجدات يا سيادة الرئيس:\n' + evs.map((e) => '• ' + e.title_ar).join('\n'), kind: 'news' };
  }
  if (parsed.intent === 'ask_report') {
    if (parsed.ministry_id) {
      const m = await ministryReport(worldId, parsed.ministry_id);
      if (m) {
        return {
          text: `حاضر يا سيادة الرئيس. تقرير ${m.name_ar}:\nالوزير: ${m.minister_name} · الأداء ${Math.round(m.performance)}% · الرضا ${Math.round(m.satisfaction)}%\nالميزانية ${(Number(m.budget_egp) / 1e9).toFixed(0)} مليار ج.م · المصروف ${(Number(m.spent_egp) / 1e9).toFixed(1)} مليار\nالمؤشر: ${m.kpi_ar || '—'}`,
          kind: 'report',
        };
      }
    }
    const e = ctx.egypt || {};
    return {
      text: `تقرير عام يا سيادة الرئيس:\nالناتج ${e.gdp_billion_usd} مليار دولار · التضخم ${e.inflation}% · الدولار ${e.fx} ج.م\nالاحتياطي ${e.reserves_billion} مليار دولار · البطالة ${e.unemployment}%\nالاستقرار ${e.stability}% · رضا الشارع ${e.satisfaction}%`,
      kind: 'report',
    };
  }

  if (parsed.intent === 'request_meeting') {
    let when = parsed.when && !Number.isNaN(Date.parse(parsed.when)) ? new Date(parsed.when) : new Date(Date.now() + 86400000);
    // "بكرة الصبح" يعني موعد صباحي، مش نفس الساعة بكرة.
    const t = String(text || '');
    if (!/\d/.test(t)) {
      const hour = /صبح|الصبح|بدري/.test(t) ? 9 : /(بعد الضهر|الضهر|ظهر)/.test(t) ? 14 : /(بالليل|مسا|المسا|ليلا)/.test(t) ? 20 : null;
      if (hour != null) when = cairoHour(when, hour);
    }
    const mins = parsed.ministry_id ? (await d.query(
      `SELECT ms.minister_name, m.name_ar FROM ministry_state ms JOIN ministries m ON m.id=ms.ministry_id WHERE ms.world_id=$1 AND m.id=$2`, [worldId, parsed.ministry_id])).rows[0] : null;
    const withName = parsed.official_name || mins?.minister_name || 'رئيس الوزراء';
    const ins = (await d.query(
      `INSERT INTO meetings (world_id,title_ar,with_name_ar,place_ar,starts_at,duration_minutes,status,notes_ar)
       VALUES ($1,$2,$3,'مكتب الرئيس',$4,30,'proposed',$5) RETURNING id`,
      [worldId, `اجتماع مع ${withName}${mins ? ' — ' + mins.name_ar : ''}`, withName, when.toISOString(), parsed.note || text])).rows[0];
    const whenStr = when.toLocaleString('ar-EG', { timeZone: 'Africa/Cairo', hour12: true, weekday: 'long', hour: '2-digit', minute: '2-digit' });
    return {
      text: `حاضر يا سيادة الرئيس. جهزت مقترح اجتماع مع ${withName} ${whenStr}.\nمحتاج اعتمادك عشان يتسجل في جدول اليوم. (رقم المقترح ${ins.id})`,
      kind: 'meeting_proposal', meeting_id: ins.id,
    };
  }

  if (parsed.intent === 'request_visit') {
    const ins = (await d.query(
      `INSERT INTO meetings (world_id,title_ar,with_name_ar,place_ar,starts_at,duration_minutes,status,notes_ar)
       VALUES ($1,$2,'محافظ المكان','زيارة ميدانية',$3,120,'proposed',$4) RETURNING id`,
      [worldId, parsed.title || 'زيارة ميدانية', new Date(Date.now() + 86400000).toISOString(), text])).rows[0];
    return { text: `تمام يا سيادة الرئيس. سجّلت طلب زيارة ميدانية كمقترح (رقم ${ins.id})، وجهزت جدولًا مبدئيًا. تحب أضيف مقابلة المحافظ ومؤتمر صحفي؟`, kind: 'visit_proposal', meeting_id: ins.id };
  }

  if (parsed.intent === 'direct_ministry' || parsed.intent === 'issue_statement') {
    const ministry = parsed.ministry_id || 'localdev';
    const ins = (await d.query(
      `INSERT INTO decisions (world_id,title_ar,description_ar,body_ar,cost_egp,duration_days,status,started_at,due_at)
       VALUES ($1,$2,$3,$4,0,2,'executing',now(),$5) RETURNING id`,
      [worldId, parsed.title || 'توجيه رئاسي', text, null, new Date(Date.now() + 2 * 86400000).toISOString()])).rows[0];
    await d.query(
      `INSERT INTO events (world_id,occurred_at,category,severity,title_ar,body_ar,place_ar,status,actions,meta,source_kind)
       VALUES ($1,now(),'political','low',$2,$3,'الرئاسة','open','[]'::jsonb,$4,'presidential_order')`,
      [worldId, `توجيه رئاسي: ${parsed.title || text.slice(0, 60)}`, text, JSON.stringify({ ministry, decision_id: ins.id })]);
    return { text: `تم يا سيادة الرئيس. سجّلت التوجيه (قرار ${ins.id}) وبعت للجهة المختصة، ومتابعة التقرير خلال ٤٨ ساعة.`, kind: 'decision', decision_id: ins.id };
  }

  // answer: let the model speak, but only over real context
  if (await aiReady()) {
    try {
      const t = await generate({
        system: SECRETARY_SYSTEM,
        prompt: `بيانات الدولة الآن (JSON):\n${JSON.stringify(ctx).slice(0, 2500)}\n\nالرئيس يقول: """${text}"""\nردّ كسكرتيرة في ٢-٤ أسطر، ولو الطلب إجراء اقترحه.`,
        maxTokens: 900,
      });
      return { text: t, kind: 'answer' };
    } catch (e) {
      console.error('assistant answer failed', e.message);
    }
  }
  return {
    text: 'تحت أمرك يا سيادة الرئيس. أقدر أطلعلك تقرير عام أو تقرير أي وزارة، أجهز اجتماع أو زيارة، أو أسجل توجيهًا لأي جهة.',
    kind: 'answer',
  };
}

// محادثة مع شخصية (وزير/محافظ) بذاكرة
export async function talkToOfficial(worldId, officialId, text) {
  const d = await db();
  const off = (await d.query('SELECT * FROM officials WHERE id=$1 AND world_id=$2', [worldId, officialId])).rows[0];
  if (!off) throw new Error('official not found');
  const mem = (await d.query(
    `SELECT text_ar, created_at FROM character_memory WHERE world_id=$1 AND official_id=$2 ORDER BY created_at DESC LIMIT 8`, [worldId, officialId])).rows;
  const ctx = await worldContext(worldId);
  await d.query(`INSERT INTO conversations (world_id,channel,official_id,role,text_ar) VALUES ($1,'official',$2,'user',$3)`, [worldId, officialId, text]);

  let reply;
  if (await aiReady()) {
    const traits = off.traits || {};
    try {
      reply = await generate({
        system: `أنت ${off.name}، ${off.role_ar} في ${off.office_ar || 'الحكومة المصرية'} داخل محاكاة رئاسية.
شخصيتك: ${traits.style || 'متوازن'}، وولاؤك للرئيس ${traits.loyalty ?? 70}/100.
تتكلم عربي فصيح رسمي موجز، باحترام للرئيس، وتعطي رأيًا واضحًا وقد تعترض بأدب إذا كان الطلب غير واقعي.
لا تخترع أرقامًا خارج البيانات المعطاة.`,
        prompt: `بيانات الدولة (JSON):\n${JSON.stringify(ctx).slice(0, 2000)}\n\nذكرياتك عن لقاءات سابقة:\n${mem.map((m) => '- ' + m.text_ar).join('\n') || '(لا يوجد)'}\n\nالرئيس يقول لك: """${text}"""\nردّ في ٢-٤ أسطر بصفتك ${off.role_ar}.`,
        maxTokens: 900,
      });
    } catch (e) { console.error('official talk failed', e.message); }
  }
  if (!reply) {
    reply = `تحت أمر سيادة الرئيس. ${off.role_ar === 'وزير' ? 'الوزارة' : 'المكتب'} جاهز لتنفيذ التوجيهات، وسأرفع تقريرًا مكتوبًا خلال ٢٤ ساعة.`;
  }
  await d.query(`INSERT INTO conversations (world_id,channel,official_id,role,text_ar) VALUES ($1,'official',$2,'official',$3)`, [worldId, officialId, reply]);
  await d.query(`INSERT INTO character_memory (world_id,official_id,kind,text_ar) VALUES ($1,$2,'meeting',$3)`,
    [worldId, officialId, `الرئيس طلب: ${text.slice(0, 160)} — وكان الرد: ${reply.slice(0, 120)}`]);
  return { official: { id: off.id, name: off.name, role: off.role_ar, office: off.office_ar }, reply };
}

export async function listOfficials(worldId) {
  const d = await db();
  return (await d.query(
    `SELECT o.id, o.name, o.role_ar, o.office_ar, o.ministry_id, o.governorate_id,
            (SELECT count(*)::int FROM character_memory cm WHERE cm.official_id=o.id AND cm.world_id=$1) memories
     FROM officials o WHERE o.world_id=$1 ORDER BY o.role_ar, o.name`, [worldId])).rows;
}

export async function officialDetail(worldId, id) {
  const d = await db();
  const off = (await d.query('SELECT * FROM officials WHERE id=$1 AND world_id=$2', [id, worldId])).rows[0];
  if (!off) return null;
  const mem = (await d.query('SELECT text_ar, kind, created_at FROM character_memory WHERE world_id=$1 AND official_id=$2 ORDER BY created_at DESC LIMIT 20', [worldId, id])).rows;
  const conv = (await d.query('SELECT role, text_ar, created_at FROM conversations WHERE world_id=$1 AND official_id=$2 ORDER BY created_at DESC LIMIT 20', [worldId, id])).rows.reverse();
  return { official: off, memory: mem, conversation: conv };
}

// يحوّل التاريخ لنفس اليوم لكن بساعة محددة بتوقيت القاهرة (مهما كان توقيت السيرفر).
function cairoOffsetMinutes(date) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(date).reduce((a, x) => (a[x.type] = x.value, a), {});
  const asUTC = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
  return (asUTC - date.getTime()) / 60000;
}
function cairoHour(base, hour) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(base).reduce((a, x) => (a[x.type] = x.value, a), {});
  const naive = Date.UTC(+p.year, +p.month - 1, +p.day, hour, 0, 0);
  const off = cairoOffsetMinutes(new Date(naive));
  return new Date(naive - off * 60000);
}

export async function confirmMeeting(worldId, meetingId) {
  const d = await db();
  const m = (await d.query(`UPDATE meetings SET status='confirmed' WHERE id=$1 AND world_id=$2 RETURNING *`, [meetingId, worldId])).rows[0];
  if (!m) return null;
  const when = new Date(m.starts_at).toLocaleString('ar-EG', { timeZone: 'Africa/Cairo', hour12: true });
  await d.query(
    `INSERT INTO events (world_id,occurred_at,category,severity,title_ar,body_ar,place_ar,status,actions,meta,source_kind)
     VALUES ($1,now(),'political','low',$2,$3,$4,'open','[]'::jsonb,$5,'presidential_order')`,
    [worldId, `اجتماع معتمد: ${m.title_ar}`, `تم اعتماد موعد الاجتماع في ${when}`, m.place_ar, JSON.stringify({ meeting_id: m.id })]);
  // محضر الاجتماع يتسجل في الملفات، والذكرى تدخل لملف الشخص المعني.
  await d.query(
    `INSERT INTO documents (world_id,title_ar,body_ar,kind,ref_type,ref_id) VALUES ($1,$2,$3,'minutes','meeting',$4)`,
    [worldId, 'محضر اجتماع: ' + m.title_ar,
      `الموعد: ${when}\nالمكان: ${m.place_ar || 'قصر الاتحادية'}\nالحضور: ${m.with_name_ar || 'مكتب الرئيس'}\nالحالة: معتمد من رئيس الجمهورية.`,
      String(m.id)]);
  if (m.with_official_id) {
    await d.query(
      `UPDATE officials SET memory = memory || $3::jsonb WHERE id=$1 AND world_id=$2`,
      [m.with_official_id, worldId, JSON.stringify([{ at: new Date().toISOString(), note: `اجتماع معتمد: ${m.title_ar}` }])]);
  }
  await d.query(
    `INSERT INTO notifications (world_id,level,title_ar,body_ar) VALUES ($1,'info',$2,$3)`,
    [worldId, 'اجتماع معتمد: ' + m.title_ar, `تسجل في الأجندة والمحضر اتسجل في الملفات (${when}).`]);
  return m;
}

export async function todaysAgenda(worldId) {
  const d = await db();
  return (await d.query(
    `SELECT id, title_ar, with_name_ar, place_ar, starts_at, duration_minutes, status, COALESCE(kind,'meeting') AS kind FROM meetings
     WHERE world_id=$1 AND starts_at >= now() - interval '1 day' ORDER BY starts_at LIMIT 20`, [worldId])).rows;
}
