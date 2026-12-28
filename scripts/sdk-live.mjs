import { db } from '/workspace/president/src/db.mjs';
import { GoogleGenAI, Modality } from '@google/genai';
const d = await db();
const key = (await d.query("SELECT value FROM app_settings WHERE key='gemini_api_key'")).rows[0].value;
const ai = new GoogleGenAI({ apiVersion: 'v1beta', apiKey: key });
const token = await ai.authTokens.create({ config: { uses: 1, expireTime: new Date(Date.now() + 1800000).toISOString() } });
console.log('token name:', token.name.slice(0, 30) + '...');

const client = new GoogleGenAI({ apiVersion: 'v1beta', apiKey: token.name });
let audio = 0, text = '';
const session = await client.live.connect({
  model: 'gemini-live-1',
  config: { responseModalities: [Modality.AUDIO], outputAudioTranscription: {}, systemInstruction: { parts: [{ text: 'أنتِ مريم، السكرتيرة الرئاسية. اتكلمي بالمصري، جمل قصيرة.' }] } },
  callbacks: {
    onopen: () => console.log('OPEN'),
    onmessage: (m) => {
      if (m.setupComplete) { console.log('SETUP COMPLETE'); session.sendClientContent({ turns: [{ role: 'user', parts: [{ text: 'قولي أهلاً يا سيادة الرئيس' }] }], turnComplete: true }); }
      const sc = m.serverContent;
      if (sc) {
        if (sc.outputTranscription?.text) text += sc.outputTranscription.text;
        if (sc.modelTurn?.parts) for (const p of sc.modelTurn.parts) if (p.inlineData?.data) audio += Math.floor(p.inlineData.data.length * 3 / 4);
        if (sc.turnComplete) { console.log('MARY:', text.slice(0, 200)); console.log('AUDIO bytes', audio); session.close(); }
      }
    },
    onerror: (e) => console.log('ERR', e?.message || String(e).slice(0, 150)),
    onclose: (e) => console.log('CLOSE', e?.code, (e?.reason || '').slice(0, 150)),
  },
});
setTimeout(async () => { try { session.close(); } catch {} (await db()).close(); process.exit(0); }, 25000);
