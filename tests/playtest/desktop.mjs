// Desktop playtest: League match then Practice Rummy 500 + two jokers, then Hand History.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
const dir = resolve('.');
const OUT = join(dir, 'out/playtest/desktop'); mkdirSync(OUT, { recursive: true });
const T0 = Date.now(); const el = () => Math.round((Date.now() - T0) / 1000);
const LEAGUE_MS = Number(process.env.LEAGUE_MIN || 12) * 60000, TOTAL_MS = Number(process.env.TOTAL_MIN || 24) * 60000;
function findPlaywright() {
  const roots = [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))];
  for (const r of roots) { const p = join(r, 'node_modules', 'playwright-core'); if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core'); }
  if (existsSync('/node_modules/playwright-core')) return createRequire('/x.js')('/node_modules/playwright-core');
  throw new Error('playwright-core not found');
}
const { chromium } = findPlaywright();
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/plain', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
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
const { browser, gpu, close } = await launchChrome(chromium);
console.log('# chrome on', gpu);
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') console.log('  console error:', m.text().slice(0, 200)); });
page.on('pageerror', (e) => console.log('  pageerror', e.message));
let n = 0;
const shot = async (tag) => { await page.waitForTimeout(2500); const f = `${String(++n).padStart(2, '0')}.png`; await page.screenshot({ path: join(OUT, f), timeout: 15000 }).catch((e) => console.log('shot fail', e.message.split('\n')[0])); console.log(`[${el()}s] shot ${f} ${tag}`); };
const find = (name) => page.getByRole('button', { name, exact: true }).or(page.getByRole('switch', { name, exact: true })).or(page.getByRole('checkbox', { name, exact: true })).or(page.getByRole('combobox', { name, exact: true })).or(page.getByRole('option', { name, exact: true })).first();
const has = async (name, t = 300) => find(name).waitFor({ timeout: t }).then(() => true, () => false);
const press = async (name, t = 20000) => {
  const e = find(name); await e.waitFor({ timeout: t }); await page.waitForTimeout(1500);
  const b = await e.boundingBox(); const x = b.x + b.width / 2, y = b.y + b.height / 2;
  await page.mouse.move(x, y); await page.waitForTimeout(150); await page.mouse.down(); await page.waitForTimeout(80); await page.mouse.up(); await page.waitForTimeout(700);
};
const labels = () => page.locator('#starhermit-access [aria-label]').evaluateAll((e) => e.map((x) => x.getAttribute('aria-label')));
const handLabels = async () => (await labels()).filter((l) => l.includes(', value '));
const waitHand = async (ok) => { for (let i = 0; i < 40; i++) { if (ok((await handLabels()).length)) { await page.waitForTimeout(1000); return true; } await page.waitForTimeout(500); } return false; };
const dump = async (tag) => console.log(`[${el()}s] ${tag}: ` + (await labels()).join(' | ').slice(0, 700));

const RK = { A: 1, J: 11, Q: 12, K: 13 };
const parse = (l) => { const m = l.match(/^(10|[A2-9JQK])([♠♥♦♣])/u); return m ? { l, r: RK[m[1]] ?? Number(m[1]), s: m[2], v: Number(l.match(/value (\d+)/)[1]) } : { l, joker: true, v: 0, r: 0, s: '?' }; };
function findMeld(cards) {
  const real = cards.filter((c) => !c.joker);
  const by = {}; for (const c of real) (by[c.r] ??= []).push(c);
  let best = null; const val = (m) => m.reduce((a, c) => a + c.v, 0);
  for (const g of Object.values(by)) { const u = [...new Map(g.map((c) => [c.s, c])).values()]; if (u.length >= 3 && (!best || val(u) > val(best))) best = u; }
  const bs = {}; for (const c of real) (bs[c.s] ??= []).push(c);
  for (const g of Object.values(bs)) {
    g.sort((a, b) => a.r - b.r); let run = [];
    for (const c of g) { if (run.length && c.r === run[run.length - 1].r + 1) run.push(c); else if (run.length && c.r === run[run.length - 1].r) continue; else { if (run.length >= 3 && (!best || val(run) > val(best))) best = [...run]; run = [c]; } }
    if (run.length >= 3 && (!best || val(run) > val(best))) best = [...run];
  }
  return best;
}
function discardPick(cards) {
  // keep pairs / near-runs: score each card by connectivity, discard lowest connectivity, tie high value
  const sc = (c) => { let s = 0; for (const o of cards) { if (o === c || o.joker) continue; if (o.r === c.r) s += 3; else if (o.s === c.s && Math.abs(o.r - c.r) === 1) s += 3; else if (o.s === c.s && Math.abs(o.r - c.r) === 2) s += 1.5; } return s; };
  return [...cards].sort((a, b) => (sc(a) - sc(b)) || (b.v - a.v))[0];
}
let stats = { rounds: 0, melds: 0, discards: 0, layoffs: 0, turns: 0 };
async function playUntil(deadline) {
  let drawn = false, lastShot = 0;
  while (Date.now() < deadline) {
    if (await has('Next round', 200)) { await shot('round over'); stats.rounds++; await press('Next round'); drawn = false; continue; }
    const over = await page.getByText(/Match over|You win|You lose|Victory|Defeat|match complete/i).first().isVisible().catch(() => false);
    if (over) { await shot('match over'); await dump('match over'); return 'over'; }
    const myDraw = await page.getByText('Your turn — draw').first().isVisible().catch(() => false);
    if (myDraw && !drawn) {
      const before = (await handLabels()).length;
      if (stats.turns % 4 === 0) await dump('turn ' + stats.turns);
      // take the discard if it is useful to a meld (simple: same rank as a card we hold or adjacent same suit)
      let took = false;
      const hand = (await handLabels()).map(parse);
      const top = (await labels()).find((l) => /^Take discard/.test(l) || false);
      await press('Draw deck'); await waitHand((x) => x > before); drawn = true; stats.turns++;
      if (Date.now() - lastShot > 90000) { lastShot = Date.now(); await shot('after draw'); }
      continue;
    }
    if (drawn) {
      const hand = (await handLabels()).map(parse);
      const m = findMeld(hand);
      if (m && hand.length - m.length >= 1) {
        for (const c of m) await press(c.l, 8000);
        const before = hand.length; await press('Meld'); const ok = await waitHand((x) => x < before);
        if (ok) { stats.melds++; console.log(`[${el()}s] melded ${m.map((c) => c.l.split(',')[0]).join(' ')}`); await shot('meld'); continue; }
        console.log('meld rejected'); for (const c of m) await press(c.l, 8000).catch(() => {}); // deselect
      }
      // lay off attempt: try each card with Lay off if the button is enabled
      const cards = (await handLabels()).map(parse);
      const d = discardPick(cards);
      const before = cards.length; await press(d.l, 8000); await press('Discard'); const ok = await waitHand((x) => x < before);
      console.log(`[${el()}s] discard ${d.l} ok=${ok}`); if (ok) { stats.discards++; drawn = false; }
      continue;
    }
    await page.waitForTimeout(2000);
  }
  return 'timeout';
}
try {
  await page.goto(url, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 90000 });
  await page.waitForTimeout(4000); await shot('title'); await dump('title');
  await press('Play'); await shot('mode select'); await dump('modes');
  await press('League'); await shot('league selected'); await dump('league');
  await press('Start'); await page.waitForTimeout(5000); await shot('league table'); await dump('league table');
  console.log('league:', await playUntil(Math.min(Date.now() + LEAGUE_MS, T0 + TOTAL_MS - 7 * 60000)), JSON.stringify(stats));
  await shot('league end'); await dump('league end');
  // Practice
  await page.goto(url, { waitUntil: 'load' }); await page.waitForTimeout(6000);
  await shot('title again'); await dump('title again');
  if (await has('Play', 3000)) { await press('Play'); await press('Practice'); await dump('practice'); await shot('practice');
    for (const [cur, opt] of [['Classic', 'Rummy 500'], ['No jokers', 'Two jokers']]) {
      try { if (await has(cur, 1500)) { await press(cur); await shot('select ' + cur); await dump('options'); await press(opt); await page.waitForTimeout(1000); } else { console.log('no select', cur); } } catch (e) { console.log('select fail', cur, e.message.split('\n')[0]); await dump('selectfail'); }
    }
    await shot('practice configured'); await dump('configured');
    await press('Start'); await page.waitForTimeout(5000); await shot('r500 table'); await dump('r500');
    console.log('r500:', await playUntil(Math.min(Date.now() + 5 * 60000, T0 + TOTAL_MS - 1.5 * 60000)), JSON.stringify(stats));
    await shot('r500 end'); await dump('r500 end');
  }
  await page.goto(url, { waitUntil: 'load' }); await page.waitForTimeout(6000);
  if (await has('Hand History', 5000)) { await press('Hand History'); await shot('history'); await dump('history'); }
} catch (e) { console.log('FAILED', e.message.split('\n')[0]); await dump('fail'); await shot('failed'); }
await close(); server.close(); process.exit(0);
