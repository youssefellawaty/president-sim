// مريم — السكرتيرة التنفيذية للمحافظ. كل رد مبني على بيانات المحافظة الفعلية.
import { db } from '../db.mjs';
import { generate } from '../ai.mjs';

const egp = (v) => (Number(v) / 1e6 >= 1000 ? (Number(v) / 1e9).toFixed(2) + ' مليار' : Math.round(Number(v) / 1e6) + ' مليون');

export async function govContext(worldId) {
  const d = await db();
  const st = (await d.query('SELECT * FROM gov_state WHERE world_id=$1', [worldId])).rows[0] || {};
  const projects = (await d.query(
    `SELECT p.name_ar, p.progress, p.stage, p.status, c.name_ar AS center FROM gov_projects p JOIN gov_centers c ON c.id=p.center_id
     ORDER BY CASE p.status WHEN 'running' THEN 0 WHEN 'ready' THEN 1 ELSE 2 END, p.created_at DESC LIMIT 8`)).rows;
  const issues = (await d.query(
    `SELECT i.text_ar, i.priority, c.name_ar AS center FROM gov_issues i JOIN gov_centers c ON c.id=i.center_id
     WHERE i.status='open' ORDER BY i.priority LIMIT 5`)).rows;
  const centers = (await d.query('SELECT name_ar, services, health, education, roads FROM gov_centers ORDER BY services DESC')).rows;
  const officials = (await d.query('SELECT name, role_ar, performance FROM gov_officials ORDER BY performance DESC LIMIT 6')).rows;
  const meetings = (await d.query("SELECT title_ar, topic_ar FROM gov_meetings WHERE status='proposed' LIMIT 3")).rows;
  return { st, projects, issues, centers, officials, meetings };
}

function rules(text, ctx) {
  const t = String(text || '');
  const { st, projects, issues, centers, officials, meetings } = ctx;
  if (/ميزانية|فلوس|مصروف|باقي|متاح/.test(t)) {
    return `الميزانية ${egp(st.budget_total)} جنيه، اتصرف منها ${egp(st.budget_spent)}، والمتاح ${egp(Number(st.budget_total) - Number(st.budget_spent))}.`;
  }
  if (/مشروع|مشروعات|بناء/.test(t)) {
    if (!projects.length) return 'مفيش مشروعات مسجلة لحد دلوقتي يا سيادة المحافظ — نقدر نبدأ واحد من شاشة المشروعات.';
    const run = projects.filter((p) => p.status === 'running');
    const ready = projects.filter((p) => p.status === 'ready');
    return `عندك ${projects.length} مشروع. الجاري: ${run.slice(0, 3).map((p) => `${p.name_ar} (${Math.round(p.progress)}% · ${p.center})`).join(' · ') || 'مفيش'}${ready.length ? ` — وجاهز للافتتاح: ${ready.map((p) => p.name_ar).join(' · ')}` : ''}.`;
  }
  if (/مشكل|شكاو|مواطن|عاجل/.test(t)) {
    if (!issues.length) return 'مفيش مشكلات مفتوحة دلوقتي.';
    return `أهم ${issues.length} مشكلة: ${issues.map((i) => `${i.text_ar} (${i.center})`).join(' · ')}.`;
  }
  if (/مركز|مراكز|دسوق|قلين|بيلا|الحامول|فوه|مطوبس|البرلس|الرياض|كفر الشيخ|سيدي سالم/.test(t)) {
    const named = centers.find((c) => t.includes(c.name_ar));
    if (named) return `${named.name_ar}: الخدمات ${Math.round(named.services)}% · الصحة ${Math.round(named.health)}% · التعليم ${Math.round(named.education)}% · الطرق ${Math.round(named.roads)}%.`;
    const worst = [...centers].sort((a, b) => a.services - b.services)[0];
    return `أقوى مركز في الخدمات ${centers[0].name_ar} (${Math.round(centers[0].services)}%)، وأضعف مركز ${worst.name_ar} (${Math.round(worst.services)}%).`;
  }
  if (/مسؤول|مسؤولين|سكرتير|وكيل/.test(t)) {
    return `أهم المسؤولين: ${officials.slice(0, 4).map((o) => `${o.name} (${o.role_ar}) ${Math.round(o.performance)}%`).join(' · ')}.`;
  }
  if (/اجتماع|أجندة|اجندة|مواعيد/.test(t)) {
    if (!meetings.length) return 'مفيش اجتماعات معلقة على الأجندة دلوقتي.';
    return `على الأجندة: ${meetings.map((m) => m.title_ar).join(' · ')}.`;
  }
  if (/مؤشر|أداء|وضع|تقرير|حالة/.test(t)) {
    return `حالة المحافظة: الخدمات ${Math.round(st.services)}% · الصحة ${Math.round(st.health)}% · التعليم ${Math.round(st.education)}% · الطرق ${Math.round(st.roads)}% · فرص العمل ${Math.round(st.jobs)}% · رضا المواطنين ${Math.round(st.satisfaction)}%.`;
  }
  return null;
}

export async function maryAsk(worldId, text) {
  const d = await db();
  const ctx = await govContext(worldId);
  await d.query("INSERT INTO gov_chat (world_id,role,text_ar) VALUES ($1,'user',$2)", [worldId, text]);

  let answer = rules(text, ctx);
  if (!answer) {
    try {
      const sys = 'أنتِ "مريم"، السكرتيرة التنفيذية لمحافظ كفر الشيخ داخل لعبة محاكاة. اتكلمي باللهجة المصرية، جمل قصيرة، ومتخترعيش أي رقم مش موجود في البيانات.';
      const facts = [
        `الميزانية ${egp(ctx.st.budget_total)}، اتصرف ${egp(ctx.st.budget_spent)}.`,
        `المؤشرات: خدمات ${Math.round(ctx.st.services)}%، صحة ${Math.round(ctx.st.health)}%، تعليم ${Math.round(ctx.st.education)}%، طرق ${Math.round(ctx.st.roads)}%، وظائف ${Math.round(ctx.st.jobs)}%، رضا ${Math.round(ctx.st.satisfaction)}%.`,
        `المشروعات: ${ctx.projects.map((p) => `${p.name_ar} ${Math.round(p.progress)}% (${p.status})`).join(' | ') || 'مفيش'}.`,
        `المشكلات المفتوحة: ${ctx.issues.map((i) => i.text_ar).join(' | ') || 'مفيش'}.`,
        `المراكز: ${ctx.centers.map((c) => `${c.name_ar} خدمات ${Math.round(c.services)}%`).join(' | ')}.`,
        `المسؤولون: ${ctx.officials.map((o) => `${o.name} ${o.role_ar} ${Math.round(o.performance)}%`).join(' | ')}.`,
        `أجندة الاجتماعات: ${ctx.meetings.map((m) => m.title_ar).join(' | ') || 'فاضية'}.`,
      ].join('\n');
      answer = await generate({ system: sys, prompt: `بيانات المحافظة:\n${facts}\n\nسؤال المحافظ: ${text}\n\nردّي في سطرين بالكتير.`, maxTokens: 220, temperature: 0.7 });
    } catch (e) {
      answer = 'معلش يا سيادة المحافظ، مقدرتش أجاوب دلوقتي. تسألني عن الميزانية أو المشروعات أو المشكلات أو المراكز وأنا أجاوب من البيانات على طول.';
    }
  }
  await d.query("INSERT INTO gov_chat (world_id,role,text_ar) VALUES ($1,'assistant',$2)", [worldId, answer]);
  return { text: answer };
}

export async function maryHistory(worldId, limit = 30) {
  const d = await db();
  return (await d.query('SELECT role, text_ar, created_at FROM gov_chat WHERE world_id=$1 ORDER BY created_at DESC LIMIT $2', [worldId, limit])).rows.reverse();
}
