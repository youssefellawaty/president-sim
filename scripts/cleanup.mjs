import { db } from '../src/db.mjs';
const d = await db();
const dup = await d.query(`
  DELETE FROM events a USING events b
  WHERE a.id > b.id AND a.world_id=b.world_id AND a.title_ar=b.title_ar AND a.occurred_at=b.occurred_at
  RETURNING a.id`);
await d.query('DELETE FROM notifications WHERE event_id NOT IN (SELECT id FROM events)');
await d.query("DELETE FROM telegram_links WHERE chat_id=555");
await d.query("DELETE FROM telegram_log WHERE chat_id=555");
await d.query("DELETE FROM telegram_codes");
console.log('duplicates removed:', dup.rowCount);
await d.close();
