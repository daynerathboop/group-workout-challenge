// Draws the home-screen icons (a tally mark: four white bars and a red strike) so no image files need storing.
import { deflateSync, crc32 } from 'node:zlib';
import { writeFileSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
};
// Shapes on a 512 grid, painted in order: colour, corners.
const strike = (([x1, y1], [x2, y2], w) => {
  const l = Math.hypot(x2 - x1, y2 - y1), dx = (-(y2 - y1) / l) * (w / 2), dy = ((x2 - x1) / l) * (w / 2);
  return [[x1 + dx, y1 + dy], [x2 + dx, y2 + dy], [x2 - dx, y2 - dy], [x1 - dx, y1 - dy]];
})([74, 334], [438, 178], 46);
const SHAPES = [
  ...[132, 215, 297, 380].map((x) => [[243, 244, 245], [[x - 21, 126], [x + 21, 126], [x + 21, 386], [x - 21, 386]]]),
  [[229, 38, 43], strike],
];
const inside = (x, y, pts) => {
  let sign = 0;
  for (let i = 0; i < pts.length; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length], c = Math.sign((bx - ax) * (y - ay) - (by - ay) * (x - ax));
    if (c && sign && c !== sign) return false;
    sign ||= c;
  }
  return true;
};
const SUB = 4; // samples per pixel side, for smooth edges
for (const n of [180, 192, 512]) {
  const px = Buffer.alloc(n * (n * 3 + 1));
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const sum = [0, 0, 0];
    for (let s = 0; s < SUB * SUB; s++) {
      const u = ((x + ((s % SUB) + 0.5) / SUB) * 512) / n, v = ((y + (Math.floor(s / SUB) + 0.5) / SUB) * 512) / n;
      let colour = [28, 30, 33];
      for (const [c, pts] of SHAPES) if (inside(u, v, pts)) colour = c;
      colour.forEach((c, i) => (sum[i] += c));
    }
    sum.forEach((c, i) => { px[y * (n * 3 + 1) + 1 + x * 3 + i] = Math.round(c / (SUB * SUB)); });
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
