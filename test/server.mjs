// Local stand-in for Vercel, with a clock that can be moved: GET /__now?t=ISO
import http from 'node:http'; import { readFile } from 'node:fs/promises';
let offset = 0; const RealDate = Date;
globalThis.Date = class extends RealDate { constructor(...a) { a.length ? super(...a) : super(RealDate.now() + offset); } static now() { return RealDate.now() + offset; } };
// Stands in for Vercel's cache, so reads skip the database here too.
const kept = new Map();
process.env.NO_CACHE || (globalThis[Symbol.for('@vercel/request-context')] = { get: () => ({ cache: { get: async (k) => kept.get(k), set: async (k, v) => void kept.set(k, v), delete: async (k) => void kept.delete(k) } }) });
const { default: api } = await import('../api/index.js');
const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', woff2: 'font/woff2', webmanifest: 'application/manifest+json' };
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/__now') { offset = RealDate.parse(u.searchParams.get('t')) - RealDate.now(); return res.end('ok'); }
  if (u.pathname === '/api') {
    let raw = ''; for await (const c of req) raw += c;
    req.query = Object.fromEntries(u.searchParams); req.body = raw ? JSON.parse(raw) : undefined;
    res.status = (n) => ((res.statusCode = n), res); res.json = (o) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); }; res.send = (d) => res.end(d);
    return api(req, res);
  }
  const f = u.pathname === '/' ? 'index.html' : u.pathname.slice(1);
  try { const d = await readFile(new URL('../public/' + f, import.meta.url)); res.setHeader('content-type', types[f.split('.').pop()]); res.end(d); } catch { res.statusCode = 404; res.end(); }
}).listen(+process.env.PORT || 3100, () => console.log('up'));
