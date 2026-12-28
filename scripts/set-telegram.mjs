// Reads the bot token from a private file (never printed), stores it in the private settings
// table, records the bot username, and clears the file.
import fs from 'node:fs';
import { db, migrate } from '../src/db.mjs';

const file = process.argv[2];
const username = process.argv[3] || '';
const token = fs.readFileSync(file, 'utf8').trim();
if (!/^\d{6,}:[A-Za-z0-9_-]{30,}$/.test(token)) {
  console.error('token format unexpected, aborting');
  process.exit(1);
}
await migrate();
const d = await db();
await d.query(
  `INSERT INTO app_settings (key,value,updated_at) VALUES ('telegram_bot_token',$1,now())
   ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()`, [token]);
if (username) {
  await d.query(
    `INSERT INTO app_settings (key,value,updated_at) VALUES ('telegram_bot_username',$1,now())
     ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()`, [username.replace(/^@/, '')]);
}
const secret = (await d.query("SELECT value FROM app_settings WHERE key='telegram_webhook_secret'")).rows[0];
if (!secret) {
  const s = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, '0')).join('');
  await d.query("INSERT INTO app_settings (key,value) VALUES ('telegram_webhook_secret',$1)", [s]);
}
fs.unlinkSync(file);
const stored = (await d.query("SELECT key, length(value) len FROM app_settings ORDER BY key")).rows;
console.log('bot id:', token.split(':')[0], '| token length:', token.length, '| stored:', stored);
await d.close();
