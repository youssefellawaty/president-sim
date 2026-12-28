// Gemini for language only. Numbers, time and money always come from the rule engine.
import { db } from './db.mjs';

let cachedKey = null;
export async function apiKey() {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY;
  if (cachedKey !== null) return cachedKey;
  const d = await db();
  const row = (await d.query("SELECT value FROM app_settings WHERE key='gemini_api_key'")).rows[0];
  cachedKey = (row && row.value) || '';
  return cachedKey;
}
export const aiReady = async () => Boolean(await apiKey());

const MODEL = process.env.GEMINI_MODEL || 'gemini-flash-latest';

const AI_TIMEOUT_MS = Number(process.env.AI_TIMEOUT_MS || 7000);

async function callModel(key, body) {
  // مريم لازم ترد بسرعة؛ لو الموديل اتأخر بنرجع لقواعد اللعبة على طول.
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), AI_TIMEOUT_MS);
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${key}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    return { r, j: await r.json() };
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? 'gemini timeout' : String(e.message || e));
  } finally {
    clearTimeout(timer);
  }
}

export async function generate({ system, prompt, json = false, maxTokens = 1200, temperature = 0.8, think = false }) {
  const key = await apiKey();
  if (!key) throw new Error('no_ai_key');
  const makeBody = (withThinking) => ({
    systemInstruction: system ? { parts: [{ text: system }] } : undefined,
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      temperature,
      maxOutputTokens: maxTokens,
      ...(json ? { responseMimeType: 'application/json' } : {}),
      // Thinking tokens count against the output budget; keep them off for short replies.
      ...(withThinking ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
    },
  });
  let { r, j } = await callModel(key, makeBody(!think));
  if (!r.ok && r.status === 400) ({ r, j } = await callModel(key, makeBody(false)));
  if (!r.ok) throw new Error(`gemini ${r.status}: ${JSON.stringify(j.error?.message || j).slice(0, 200)}`);
  const text = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
  if (!text) throw new Error('gemini empty response');
  return text;
}

// Compact, factual snapshot the model may talk about. Never invented numbers.
export async function worldContext(worldId) {
  const d = await db();
  const e = (await d.query('SELECT * FROM egypt_state WHERE world_id=$1', [worldId])).rows[0];
  const events = (await d.query(
    `SELECT id, title_ar, category, severity, occurred_at FROM events WHERE world_id=$1 ORDER BY occurred_at DESC LIMIT 8`, [worldId])).rows;
  const mins = (await d.query(
    `SELECT m.name_ar, ms.minister_name, ms.performance FROM ministry_state ms JOIN ministries m ON m.id=ms.ministry_id
     WHERE ms.world_id=$1 ORDER BY ms.performance ASC LIMIT 5`, [worldId])).rows;
  const projs = (await d.query(
    `SELECT name_ar, progress, status FROM projects WHERE world_id=$1 AND status='running' ORDER BY due_at ASC LIMIT 5`, [worldId])).rows;
  return {
    egypt: e ? {
      gdp_billion_usd: Math.round(Number(e.gdp_usd) / 1e9), inflation: Number(e.inflation).toFixed(1),
      fx: Number(e.fx_egp_usd).toFixed(2), reserves_billion: Math.round(Number(e.reserves_usd) / 1e9),
      unemployment: Number(e.unemployment).toFixed(1), stability: Math.round(e.stability),
      satisfaction: Math.round(e.public_satisfaction),
    } : null,
    recent_events: events,
    weak_ministries: mins,
    running_projects: projs,
  };
}
