// فحص فعلي لـGemini Live بمفتاح المشروع: توكن مؤقت + جلسة + سؤال بالعربي.
import { db } from '../src/db.mjs';

const d = await db();
const row = (await d.query("SELECT value FROM app_settings WHERE key='gemini_api_key'")).rows[0];
const key = row.value;

const tr = await fetch(`https://generativelanguage.googleapis.com/v1beta/auth_tokens?key=${key}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uses: 1 }),
});
const tj = await tr.json();
const tok = String(tj.name || '').split('/')[1];
console.log('token', tr.status, tok ? 'ok' : JSON.stringify(tj));

const url = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=${tok}`;
const ws = new WebSocket(url);
let audioBytes = 0, text = '';
const dec = (data) => (typeof data === 'string' ? data : Buffer.from(data).toString('utf8'));

ws.onopen = () => ws.send(JSON.stringify({
  setup: {
    model: 'models/gemini-live-1',
    generationConfig: { responseModalities: ['AUDIO'], outputAudioTranscription: {} },
    systemInstruction: { parts: [{ text: 'أنتِ مريم، السكرتيرة الرئاسية لمصر. اتكلمي باللهجة المصرية، جمل قصيرة، ومفيش مقدمات.' }] },
  },
}));

ws.onmessage = (e) => {
  const s = dec(e.data);
  let j; try { j = JSON.parse(s); } catch { return; }
  if (j.setupComplete) {
    console.log('SETUP OK');
    ws.send(JSON.stringify({ clientContent: { turns: [{ role: 'user', parts: [{ text: 'مريم، إيه آخر التطورات؟' }] }], turnComplete: true } }));
    return;
  }
  const sc = j.serverContent || {};
  if (sc.outputTranscription?.text) text += sc.outputTranscription.text;
  if (sc.modelTurn?.parts) for (const p of sc.modelTurn.parts) if (p.inlineData?.data) audioBytes += Math.floor(p.inlineData.data.length * 3 / 4);
  if (sc.turnComplete) {
    console.log('MARY:', text.slice(0, 300));
    console.log('AUDIO:', audioBytes, 'bytes ≈', (audioBytes / 48000).toFixed(1), 'sec');
    ws.close();
  }
};
ws.onerror = (e) => console.log('ERR', e?.message || String(e));
ws.onclose = async (e) => { console.log('closed', e.code); (await db()).close(); process.exit(0); };
