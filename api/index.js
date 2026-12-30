import pg from 'pg';
import { handle, photo, setup, Oops } from '../lib/core.js';

const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
const db = url ? new pg.Pool({ connectionString: url, max: 3, idleTimeoutMillis: 5000 }) : null;
db?.on('error', (e) => console.error('idle connection', e.message));
// Check-ins from before launch sit in an environment variable, so names never reach the code. Format:
// {"key":"whatsapp-1","people":[{"name":"Sam","tz":"Australia/Sydney","days":{"2027-01-01":"done"}}]}
const history = process.env.HISTORY_JSON ? JSON.parse(process.env.HISTORY_JSON) : null;
let ready;

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!db) return res.status(503).json({ error: "The app is almost ready. Its database isn't connected yet." });
  try {
    ready ??= setup(db, history).catch((e) => { ready = null; throw e; });
    await ready;
    if (req.method === 'GET') {
      const p = req.query.photo && (await photo(db, String(req.query.photo)));
      if (!p) return res.status(404).json({ error: 'Not found' });
      res.setHeader('Content-Type', p.type);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=31536000, s-maxage=31536000, immutable');
      return res.status(200).send(p.data);
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Not allowed' });
    return res.status(200).json(await handle(db, req.body ?? {}, new Date()));
  } catch (e) {
    if (e instanceof Oops) return res.status(400).json({ error: e.message });
    console.error(e);
    return res.status(500).json({ error: 'Something went wrong. Try again in a moment.' });
  }
}
