import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
const dir = resolve('.');
const OUT = 'out/playtest/casual'; mkdirSync(OUT, { recursive: true });
function findPlaywright() {
  const roots = [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))];
  for (const r of roots) { const p = join(r, 'node_modules', 'playwright-core'); if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core'); }
  throw new Error('playwright-core not found');
}
const { chromium } = findPlaywright();
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/plain', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
  if (path === 'api/v1/time') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ serverTime: Date.now(), serverTimeIso: new Date().toISOString() })); return; }
  const parts = path.split('/');
  if (parts.some((p) => p.startsWith('.') || p === '..') || ['tests', 'tools', 'node_modules', 'out'].includes(parts[0])) { res.writeHead(404).end(); return; }
  const file = join(dir, path);
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;
const { launchChrome } = await import('/home/albert/games/tools/gpu-chrome.mjs');
const { browser, close } = await launchChrome(chromium);
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const t0 = Date.now(); const T = () => Math.round((Date.now() - t0) / 1000) + 's';
const log = (...a) => console.log(`[${T()}]`, ...a);
page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/adapter|GL Driver/.test(m.text())) log('console', m.type(), m.text().slice(0, 200)); });
page.on('pageerror', (e) => log('pageerror', e.message));
let n = 0;
const shot = async (tag = '') => { n++; const f = `${OUT}/${String(n).padStart(2, '0')}.png`; await page.screenshot({ path: f, timeout: 10000 }).catch((e) => log('shot fail', e.message.split('\n')[0])); log('shot', f, tag); };
const labels = () => page.locator('#starhermit-access [aria-label]').evaluateAll((e) => e.map((x) => x.getAttribute('aria-label'))).catch(() => []);
const dump = async (tag) => log('UI', tag, (await labels()).join(' | ').slice(0, 700), '| TEXT:', (await page.locator('#starhermit-access').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300));
const find = (name) => page.getByRole('button', { name, exact: true }).first();
const press = async (name, to = 15000) => {
  const el = typeof name === 'string' ? find(name) : page.getByRole('button', { name }).first();
  await el.waitFor({ timeout: to });
  await page.waitForTimeout(1500);
  const b = await el.boundingBox(); const x = b.x + b.width / 2, y = b.y + b.height / 2;
  await page.mouse.move(x, y); await page.waitForTimeout(150); await page.mouse.down(); await page.waitForTimeout(80); await page.mouse.up();
  await page.waitForTimeout(1500);
};
const tryPress = async (name, to = 4000) => { try { await press(name, to); return true; } catch { return false; } };
const handSize = () => page.locator('#starhermit-access [aria-label*=", value "]').count();
const waitHand = async (ok) => { for (let i = 0; i < 80; i++) { if (ok(await handSize())) { await page.waitForTimeout(1000); return; } await page.waitForTimeout(500); } };
const hand = () => page.locator('#starhermit-access [aria-label*=", value "]').evaluateAll((e) => e.map((x) => x.getAttribute('aria-label')));

async function playTurns(max, tag) {
  let firstMeld = null; const start = Date.now();
  for (let t = 0; t < max; t++) {
    try { await page.getByText('Your turn — draw').first().waitFor({ timeout: 180000 }); } catch { log('no turn'); await dump('noturn'); await shot('noturn'); return firstMeld; }
    let b = await handSize();
    await press('Draw deck'); await waitHand((x) => x > b);
    if (t % 2 === 0) await shot(`${tag} t${t} drawn`);
    // try to meld: select combos greedily by rank/suit
    const h = (await hand()).map((l) => l.split(',')[0]);
    const parse = (c) => ({ r: c.slice(0, -1), s: c.slice(-1), c });
    const cs = h.map(parse); let group = null;
    const byR = {}; cs.forEach((c) => (byR[c.r] ??= []).push(c));
    for (const r in byR) if (byR[r].length >= 3) { group = byR[r].slice(0, 3); break; }
    if (!group) {
      const order = ['A','2','3','4','5','6','7','8','9','10','J','Q','K'];
      const bs = {}; cs.forEach((c) => (bs[c.s] ??= []).push(c));
      for (const s in bs) { const idx = bs[s].map((c) => order.indexOf(c.r)).sort((a, b) => a - b); for (let i = 0; i + 2 < idx.length; i++) if (idx[i + 1] === idx[i] + 1 && idx[i + 2] === idx[i] + 2) { group = idx.slice(i, i + 3).map((k) => bs[s].find((c) => order.indexOf(c.r) === k)); break; } if (group) break; }
    }
    if (group) {
      log('trying meld', group.map((g) => g.c).join(' ')); const lab = await labels();
      for (const g of group) { const full = lab.find((l) => l.startsWith(g.c + ',')); await press(full); }
      b = await handSize();
      if (await tryPress('Meld')) { await waitHand((x) => x < b); if (firstMeld === null) { firstMeld = Math.round((Date.now() - start) / 1000); log('FIRST MELD after', firstMeld, 's (software render)'); await shot('meld'); await dump('after meld'); } }
    }
    // discard highest-value-ish: last card in hand
    const lab = (await labels()).filter((l) => l.includes(', value '));
    b = lab.length;
    if (b > 0) { await press(lab[lab.length - 1]); await tryPress('Discard'); await waitHand((x) => x < b); }
    if (t % 2 === 1) await shot(`${tag} t${t} discarded`);
    if (await find('Next round').count() || await page.getByText(/Match over|Victory|You win|Defeat/i).count()) { log('round end seen'); return firstMeld; }
  }
  return firstMeld;
}
try {
  await page.goto(url, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 90000 });
  log('loaded'); await page.waitForTimeout(4000); await shot('title'); await dump('title');
  const tT = Date.now();
  if (await tryPress('Daily Challenge')) { await page.waitForTimeout(3000); await shot('daily'); await dump('daily'); }
  else if (await tryPress(/Journey 1/)) { await page.waitForTimeout(3000); await shot('journey'); await dump('journey'); }
  log('clicks to table');
  const onTable = await find('Draw deck').waitFor({ timeout: 20000 }).then(() => true, () => false);
  if (onTable) { log('on table after', Math.round((Date.now() - tT) / 1000), 's'); await shot('table'); const fm = await playTurns(4, 'daily'); log('firstMeld', fm); await shot('after-daily-turns'); }
  else { await dump('not on table'); await shot('nottable'); }
  // leave: reload to title, look for Resume match
  await page.reload({ waitUntil: 'load' }); await page.waitForFunction(() => document.documentElement.dataset.starhermit === 'running', null, { timeout: 90000 });
  await page.waitForTimeout(4000); await shot('title-after-reload'); await dump('title2');
  if (await tryPress('Resume match')) { log('resumed'); await page.waitForTimeout(3000); await shot('resumed'); await dump('resumed'); await playTurns(2, 'resume'); }
  else if (await tryPress('Resume')) { await shot('resumed'); }
  // Play -> Practice -> quick 2-player target 30
  await page.reload({ waitUntil: 'load' }); await page.waitForFunction(() => document.documentElement.dataset.starhermit === 'running', null, { timeout: 90000 }); await page.waitForTimeout(4000);
  if (await tryPress('Play')) { await shot('play'); await dump('play'); }
  if (await tryPress('Practice')) { await shot('practice'); await dump('practice'); }
  for (const re of [/quick|2.player/i]) { if (await tryPress(re)) { await shot('quick'); await dump('quick'); } }
  if (await tryPress(/30/)) { await shot('t30'); await dump('t30'); }
  for (const nm of ['Start', 'Deal', 'Start match', 'Play']) if (await tryPress(nm, 3000)) { await dump('after ' + nm); break; }
  await page.waitForTimeout(3000); await shot('practice-table'); await dump('practice-table');
  if (await find('Draw deck').count()) { const fm = await playTurns(12, 'practice'); log('practice firstMeld', fm); await shot('end'); await dump('end'); }
} catch (e) { log('FAIL', String(e.message).split('\n')[0]); await shot('fail'); await dump('fail'); }
await close(); server.close(); process.exit(0);
