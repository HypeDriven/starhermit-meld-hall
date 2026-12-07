// Writes assets/textures/joker.png: the joker's card face (256 x 368, one image for both jokers), drawn by
// plain rasterising so it needs no browser:  node tools/bake-joker.mjs
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
const W = 256, H = 368;
const px = new Uint8Array(W * H * 4);
const put = (x, y, [r, g, b], a = 1) => {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 4;
  for (let k = 0; k < 3; k++) px[i + k] = Math.round(px[i + k] * (1 - a) + [r, g, b][k] * a);
  px[i + 3] = 255;
};
const inPoly = (poly, x, y) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};
const star = (cx, cy, R, r) => Array.from({ length: 10 }, (_, i) => {
  const a = -Math.PI / 2 + (i * Math.PI) / 5, d = i % 2 ? r : R;
  return [cx + Math.cos(a) * d, cy + Math.sin(a) * d];
});
const fill = (shape, color, ss = 3) => {
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let n = 0;
    for (let sy = 0; sy < ss; sy++) for (let sx = 0; sx < ss; sx++) if (shape(x + (sx + 0.5) / ss, y + (sy + 0.5) / ss)) n++;
    if (n) put(x, y, color, n / (ss * ss));
  }
};
const CREAM = [251, 246, 232], INK = [92, 38, 128], GOLD = [214, 160, 40], RED = [190, 40, 56];
fill(() => true, CREAM, 1);
fill((x, y) => x < 6 || x > W - 6 || y < 6 || y > H - 6, INK);
fill((x, y) => { const dx = x - 128, dy = y - 184; const d = Math.hypot(dx, dy); return d > 96 && d < 104; }, GOLD);
fill((x, y) => { const dx = x - 128, dy = y - 184; return Math.hypot(dx, dy) < 88 && inPoly(star(128, 184, 84, 34), x, y) === false; }, [244, 232, 206]);
fill((x, y) => inPoly(star(128, 184, 82, 33), x, y), RED);
fill((x, y) => inPoly(star(128, 184, 58, 24), x, y), GOLD);
for (const [cx, cy] of [[36, 40], [220, 328]]) fill((x, y) => inPoly(star(cx, cy, 18, 8), x, y), INK);
for (const [cx, cy] of [[220, 40], [36, 328]]) fill((x, y) => inPoly(star(cx, cy, 18, 8), x, y), RED);
// a jester's bar of diamonds under and over the star
for (let i = 0; i < 5; i++) for (const cy of [66, 302]) {
  const cx = 64 + i * 32;
  fill((x, y) => Math.abs(x - cx) + Math.abs(y - cy) < 12, i % 2 ? GOLD : INK);
}
const raw = Buffer.alloc((W * 4 + 1) * H);
for (let y = 0; y < H; y++) { raw[y * (W * 4 + 1)] = 0; Buffer.from(px.buffer, y * W * 4, W * 4).copy(raw, y * (W * 4 + 1) + 1); }
const crc = (buf) => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } let r = 0xffffffff; for (const b of buf) r = t[(r ^ b) & 255] ^ (r >>> 8); return (r ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 6;
writeFileSync(new URL('../assets/textures/joker.png', import.meta.url), Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
console.log('assets/textures/joker.png');
