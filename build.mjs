// Draws the home-screen icons (a white tick on green) so no image files need storing.
import { deflateSync, crc32 } from 'node:zlib';
import { writeFileSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
};
const dist = (x, y, [ax, ay], [bx, by]) => {
  const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
  return Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay));
};
for (const n of [180, 192, 512]) {
  const px = Buffer.alloc(n * (n * 3 + 1));
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = (x + 0.5) / n, v = (y + 0.5) / n;
    const d = Math.min(dist(u, v, [0.29, 0.53], [0.44, 0.67]), dist(u, v, [0.44, 0.67], [0.72, 0.35]));
    const a = Math.max(0, Math.min(1, (0.06 - d) * n + 0.5));
    [14, 122, 77].forEach((c, i) => { px[y * (n * 3 + 1) + 1 + x * 3 + i] = Math.round(c + (255 - c) * a); });
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(n, 0); head.writeUInt32BE(n, 4); head.set([8, 2, 0, 0, 0], 8);
  writeFileSync(new URL(`./public/icon-${n}.png`, import.meta.url), Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(px, { level: 9 })), chunk('IEND', Buffer.alloc(0))]));
}
// Lets a deploy be compared with the source it came from.
for (const f of ['public/app.js', 'public/style.css', 'public/index.html', 'lib/core.js', 'api/index.js']) {
  console.log(createHash('sha1').update(readFileSync(new URL(f, import.meta.url))).digest('hex'), f);
}
