import pg from 'pg';
import { getCache } from '@vercel/functions';
import { handle, photo, setup, Oops } from '../lib/core.js';

const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
const db = url ? new pg.Pool({ connectionString: url, max: 3, idleTimeoutMillis: 5000, connectionTimeoutMillis: 15000 }) : null;
db?.on('error', (e) => console.error('idle connection', e.message));
// Check-ins from before launch sit in an environment variable, so names never reach the code. Format:
// {"key":"whatsapp-1","people":[{"name":"Sam","tz":"Australia/Sydney","days":{"2027-01-01":"done"}}]}
const history = process.env.HISTORY_JSON ? JSON.parse(process.env.HISTORY_JSON) : null;
let ready;
// Setting up touches the database too, so it waits until something needs it.
const lazy = db && { connect: async () => { await prepare(); return db.connect(); }, query: async (...a) => { await prepare(); return db.query(...a); } };
const prepare = () => (ready ??= setup(db, history).catch((e) => { ready = null; throw e; }));

// The shared copy of the lists (see handle). Without Vercel's cache the library falls back to each server's own memory,
// where copies would disagree, so then every request goes to the database.
const shared = () => process.env.RUNTIME_CACHE_ENDPOINT || globalThis[Symbol.for('@vercel/request-context')]?.get?.()?.cache;
const KEY = 'lists-1-' + (history?.key ?? '');
const quiet = (p) => p.catch((e) => console.error('cache', e.message));
const store = {
  get: async () => getCache().get(KEY),
  set: (v) => quiet(getCache().set(KEY, v, { ttl: 3600 })),
  clear: () => quiet(getCache().delete(KEY)),
};

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (!db) return res.status(503).json({ error: "The app is almost ready. Its database isn't connected yet." });
  try {
    if (req.method === 'GET') {
      const p = req.query.photo && (await photo(lazy, String(req.query.photo)));
      if (!p) return res.status(404).json({ error: 'Not found' });
      res.setHeader('Content-Type', p.type);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=31536000, s-maxage=31536000, immutable');
      return res.status(200).send(p.data);
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Not allowed' });
    return res.status(200).json(await handle(lazy, req.body ?? {}, new Date(), shared() ? store : null));
  } catch (e) {
    if (e instanceof Oops) return res.status(400).json({ error: e.message });
    console.error(e);
    return res.status(500).json({ error: 'Something went wrong. Try again in a moment.' });
  }
}
