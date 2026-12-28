// يولّد نماذج صوتية من أصوات Gemini Live المختلفة عشان نختار أقرب صوت لمريم.
import { db } from '../src/db.mjs';
import { GoogleGenAI, Modality } from '@google/genai';
import fs from 'node:fs';

const VOICES = process.argv.slice(2).length ? process.argv.slice(2) : ['Aoede', 'Kore', 'Leda', 'Callirrhoe', 'Zephyr'];
const LINE = 'أهلاً يا سيادة الرئيس، أنا مريم سكرتيرتك الشخصية. عندي اجتماع مجلس الوزراء الساعة حداشر الصبح، وفيه تقرير جديد من وزارة الصحة محتاج قرارك.';

const d = await db();
const key = (await d.query("SELECT value FROM app_settings WHERE key='gemini_api_key'")).rows[0].value;
const ai = new GoogleGenAI({ apiVersion: 'v1beta', apiKey: key });

function wavHeader(dataLen, sampleRate = 24000) {
  const b = Buffer.alloc(44);
  b.write('RIFF', 0); b.writeUInt32LE(36 + dataLen, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sampleRate, 24); b.writeUInt32LE(sampleRate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(dataLen, 40);
  return b;
}

for (const voice of VOICES) {
  const token = await ai.authTokens.create({ config: { uses: 1, expireTime: new Date(Date.now() + 900000).toISOString() } });
  const client = new GoogleGenAI({ apiVersion: 'v1beta', apiKey: token.name });
  const chunks = [];
  const holder = { s: null, pending: [] };
  let done = false;
  const onMsg = (m) => {
    if (!holder.s) { holder.pending.push(m); return; }
    if (m.setupComplete) holder.s.sendClientContent({ turns: [{ role: 'user', parts: [{ text: 'قولي بالحرف: ' + LINE }] }], turnComplete: true });
    const sc = m.serverContent;
    if (!sc) return;
    if (sc.modelTurn?.parts) for (const p of sc.modelTurn.parts) if (p.inlineData?.data) chunks.push(Buffer.from(p.inlineData.data, 'base64'));
    if (sc.turnComplete) done = true;
  };
  const session = await client.live.connect({
    model: process.env.LIVE_MODEL || 'gemini-live-1',
    config: {
      responseModalities: [Modality.AUDIO],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
      systemInstruction: { parts: [{ text: 'أنتِ مريم، السكرتيرة الرئاسية المصرية. اتكلمي بلهجة مصرية هادية ورسمية. اقرأي الجملة اللي هيقولها الرئيس حرفيًا.' }] },
    },
    callbacks: { onmessage: onMsg, onerror: () => {}, onclose: () => {} },
  });
  holder.s = session;
  for (const m of holder.pending.splice(0)) onMsg(m);
  const t0 = Date.now();
  while (!done && Date.now() - t0 < 30000) await new Promise((r) => setTimeout(r, 250));
  try { session.close(); } catch {}
  const pcm = Buffer.concat(chunks);
  const out = `/downloads/mary-voice-${voice}.wav`;
  fs.writeFileSync(out, Buffer.concat([wavHeader(pcm.length), pcm]));
  console.log(voice, 'bytes', pcm.length, 'sec', (pcm.length / 48000).toFixed(1), out);
}
(await db()).close();
process.exit(0);
