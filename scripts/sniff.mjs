import { db } from '../src/db.mjs';
import { GoogleGenAI, Modality } from '@google/genai';
const d = await db();
const key = (await d.query("SELECT value FROM app_settings WHERE key='gemini_api_key'")).rows[0].value;
const ai = new GoogleGenAI({ apiVersion: 'v1beta', apiKey: key });
const token = await ai.authTokens.create({ config: { uses: 1 } });
const OrigWS = globalThis.WebSocket;
globalThis.WebSocket = class extends OrigWS {
  constructor(url, opts) { super(url, opts); console.log('WSURL', String(url).slice(0, 160)); }
  send(data) { if (!this.__logged) { this.__logged = 1; console.log('SEND', String(data).slice(0, 500)); } return super.send(data); }
};
const client = new GoogleGenAI({ apiVersion: 'v1beta', apiKey: token.name });
try {
  await client.live.connect({
    model: 'gemini-4-live',
    config: { responseModalities: [Modality.AUDIO], systemInstruction: { parts: [{ text: 'أنتِ مريم.' }] } },
    callbacks: { onmessage: (m) => { if (m.setupComplete) console.log('SETUP COMPLETE'); }, onerror: () => {}, onclose: () => {} },
  });
} catch (e) { console.log('CONNECT ERR', String(e.message).slice(0, 160)); }
setTimeout(async () => { (await db()).close(); process.exit(0); }, 6000);
