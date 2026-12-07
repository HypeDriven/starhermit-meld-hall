// Phone playtest of Meld Hall through the real UI (touch taps + accessibility mirror).
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
const dir = resolve('.');
const OUT = 'out/playtest/phone';
mkdirSync(OUT, { recursive: true });
const T0 = Date.now(), DEADLINE = 24 * 60 * 1000;
const left = () => DEADLINE - (Date.now() - T0);
function findPlaywright() {
  for (const r of [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))]) {
    const p = join(r, 'node_modules', 'playwright-core');
    if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core');
  }
  throw new Error('playwright-core not found');
}
const { chromium } = findPlaywright();
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/plain', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
  if (path === 'api/v1/time') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ serverTime: Date.now(), serverTimeIso: new Date().toISOString() })); return; }
  const parts = path.split('/');
  if (parts.some((p) => p.startsWith('.') || p === '..') || ['tests', 'tools', 'node_modules'].includes(parts[0])) { res.writeHead(404).end(); return; }
  const file = join(dir, path);
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;
const { launchChrome } = await import('/home/albert/games/tools/gpu-chrome.mjs');
const { browser, close } = await launchChrome(chromium);
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/adapter|GL Driver/.test(m.text())) console.log('CONSOLE', m.type(), m.text().slice(0, 200)); });
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
let n = 0;
const shot = async (tag) => { await page.waitForTimeout(4000); const f = `${OUT}/${String(++n).padStart(2, '0')}.png`; await page.screenshot({ path: f, timeout: 15000 }).catch((e) => console.log('shotfail', e.message.slice(0, 80))); console.log(`SHOT ${f} ${tag}`); };
const find = (name) => page.getByRole('button', { name, exact: true }).or(page.getByRole('switch', { name, exact: true })).or(page.getByRole('checkbox', { name, exact: true })).or(page.getByRole('combobox', { name, exact: true })).first();
const mirror = async () => (await page.locator('#starhermit-access [aria-label], #starhermit-access button, #starhermit-access [role]').evaluateAll((e) => e.map((x) => `${x.getAttribute('role') || x.tagName}:${x.getAttribute('aria-label') || x.textContent}${x.disabled || x.getAttribute('aria-disabled') === 'true' ? '(dis)' : ''}${x.getAttribute('aria-pressed') === 'true' || x.getAttribute('aria-selected') === 'true' ? '(sel)' : ''}`).slice(0, 80)).catch(() => [])).join(' | ');
const text = async () => (await page.locator('#starhermit-access').innerText().catch(() => '')).replace(/\s+/g, ' ');
const tapXY = async (x, y) => {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
  await page.waitForTimeout(80);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
};
const press = async (name, wait = 1500) => {
  const el = find(name);
  await el.waitFor({ state: 'attached', timeout: 20000 });
  await page.waitForTimeout(1500);
  let b = await el.boundingBox();
  if (process.env.DBG || name === 'Start') console.log('BOX', name, JSON.stringify(b));
  for (let i = 0; i < 4 && b && (b.y + b.height > 840 || b.y < 0); i++) { await cdp.send('Input.synthesizeScrollGesture', { x: 195, y: 500, yDistance: b.y < 0 ? 300 : -300, gestureSourceType: 'touch' }); await page.waitForTimeout(1500); b = await el.boundingBox(); console.log('BOX after scroll', name, JSON.stringify(b)); }
  await tapXY(b.x + b.width / 2, b.y + b.height / 2);
  await page.waitForTimeout(wait);
};
const has = async (name) => (await find(name).count()) > 0;
const enabled = async (name) => { const e = find(name); if (!(await e.count())) return false; return !(await e.evaluate((x) => x.disabled || x.getAttribute('aria-disabled') === 'true')); };
const handLabels = () => page.locator('#starhermit-access [aria-label*=", value "]').evaluateAll((e) => e.map((x) => x.getAttribute('aria-label').split(', value ')[0]));
const handSize = () => page.locator('#starhermit-access [aria-label*=", value "]').count();
const waitHand = async (ok) => { for (let i = 0; i < 90; i++) { if (ok(await handSize())) { await page.waitForTimeout(1200); return true; } await page.waitForTimeout(500); } return false; };
const R = { A: 1, J: 11, Q: 12, K: 13 };
const parse = (l) => { const m = /^(10|[A2-9JQK])(.)$/.exec(l); if (!m) return null; return { l, r: R[m[1]] ?? Number(m[1]), s: m[2] }; };
const val = (c) => Math.min(c.r, 10);
function findMeld(labels) {
  const cs = labels.map(parse).filter(Boolean);
  const byR = {}; cs.forEach((c) => (byR[c.r] ??= []).push(c));
  for (const k in byR) if (byR[k].length >= 3) return byR[k].slice(0, byR[k].length >= 4 ? 4 : 3).map((c) => c.l);
  const byS = {}; cs.forEach((c) => (byS[c.s] ??= []).push(c));
  for (const s in byS) {
    const a = byS[s].sort((x, y) => x.r - y.r).filter((c, i, arr) => !i || c.r !== arr[i - 1].r);
    let run = [];
    for (const c of a) { if (run.length && c.r === run[run.length - 1].r + 1) run.push(c); else { if (run.length >= 3) break; run = [c]; } }
    if (run.length >= 3) return run.map((c) => c.l);
  }
  return null;
}
function discardPick(labels) {
  const cs = labels.map(parse).filter(Boolean);
  const m = findMeld(labels) || [];
  const rest = cs.filter((c) => !m.includes(c.l));
  // keep near-pairs: prefer highest value among singles
  rest.sort((a, b) => val(b) - val(a));
  return (rest[0] || cs[0])?.l;
}
const sel = async (label) => { const el = page.locator('#starhermit-access [aria-label^="' + label + ', value "]').first(); await el.waitFor({ timeout: 10000 }); await page.waitForTimeout(1200); const b = await el.boundingBox(); await tapXY(b.x + b.width / 2, b.y + b.height / 2); await page.waitForTimeout(1200); };

// deselect every selected card (a stray selection makes Meld / Discard / Knock disabled)
const clearSel = async () => {
  for (let i = 0; i < 12; i++) {
    const on = await page.locator('#starhermit-access [aria-label*=", value "][aria-checked="true"]').evaluateAll((e) => e.map((x) => x.getAttribute('aria-label').split(', value ')[0]));
    if (!on.length) return;
    await sel(on[0]);
  }
};
async function playGame(tag, { gin = false, maxRounds = 1 } = {}) {
  let mistakes = false, turns = 0, wins = 0;
  while (left() > 0 && turns < 60) {
    const t = await text();
    if (/Next round|Play again|Main menu|Match over|Back to title/i.test(t) && !(await has('Draw deck'))) break;
    // wait for my turn
    const myTurn = await page.getByText(/Your turn — draw/).first().waitFor({ timeout: 180000 }).then(() => true, () => false);
    if (!myTurn) { console.log('no turn; text=', (await text()).slice(0, 300)); if (/Next round|Play again|Main menu|Match over/i.test(await text())) break; continue; }
    turns++;
    if (turns === 1) { await shot(tag + ' my first turn'); console.log('MIRROR', await mirror()); }
    const before = await handSize();
    // draw: take discard if it helps? keep simple: deck
    await press('Draw deck', 1500);
    await waitHand((x) => x > before);
    if (turns === 1) await shot(tag + ' after draw');
    if (turns === 2 && !mistakes) {
      mistakes = true;
      const hl = await handLabels();
      console.log('HAND', hl.join(' '));
      await sel(hl[0]); await sel(hl[1]); await sel(hl[2]);
      console.log('after 3 random selected: Meld enabled=', await enabled('Meld'), 'Knock', await enabled('Knock'));
      await shot(tag + ' 3 random selected');
      if (await has('Meld') && await enabled('Meld')) { await press('Meld'); }
      await press('Hint'); await shot(tag + ' hint'); console.log('TEXT after hint', (await text()).slice(0, 300));
      await press('Undo'); await shot(tag + ' undo pressed'); console.log('after undo hand', await handSize(), 'mirror', await mirror());
      // re-select state may persist; draw again if undone
      if (await enabled('Draw deck')) { const b2 = await handSize(); await press('Draw deck'); await waitHand((x) => x > b2); }
    }
    // melds
    await clearSel();
    for (let k = 0; k < 4; k++) {
      const hl = await handLabels();
      if (gin) break;
      const m = findMeld(hl);
      if (!m || hl.length - m.length < 1) break;
      const b = await handSize();
      for (const c of m) await sel(c);
      if (!(await enabled('Meld'))) { console.log('Meld disabled for', m.join(' ')); await shot(tag + ' meld disabled?'); break; }
      await press('Meld'); await waitHand((x) => x < b);
      await shot(tag + ' melded ' + m.join(' '));
    }
    // layoff attempt
    if (!gin && (await has('Lay off'))) {
      for (const l of await handLabels()) { await sel(l); if (await enabled('Lay off')) { const b = await handSize(); await press('Lay off'); await waitHand((x) => x < b); await shot(tag + ' laid off ' + l); break; } await sel(l); }
    }
    await clearSel();
    const hl = await handLabels();
    if (gin && await (async () => { const d = discardPick(hl); await sel(d); return enabled('Knock'); })()) {
      await shot(tag + ' knock available'); const b = await handSize(); await press('Knock'); await shot(tag + ' knocked'); await waitHand((x) => x < b); if (/Next round|Play again/.test(await text())) break; continue;
    }
    const d = discardPick(hl);
    const b = await handSize();
    if (!gin) await sel(d);
    if (!(await enabled('Discard'))) { console.log('Discard disabled?', d, await mirror()); await shot(tag + ' discard disabled'); }
    await press('Discard'); const ok = await waitHand((x) => x < b);
    if (turns % 3 === 0 || !ok) await shot(tag + ` discarded ${d} (turn ${turns})`);
    if (!ok) { console.log('hand did not shrink; maybe I went out'); await page.waitForTimeout(3000); }
  }
  await shot(tag + ' end of loop'); console.log('END TEXT', (await text()).slice(0, 600));
}

try {
  await page.goto(url, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 90000 });
  await page.waitForTimeout(5000);
  await shot('title'); console.log('TITLE', await mirror());
  await press('Play'); await shot('mode screen'); console.log('MODE', await mirror());
  await press('Practice'); await shot('practice options'); console.log('PRACTICE', await mirror());
  await shot('before start');
  await cdp.send('Input.synthesizeScrollGesture', { x: 195, y: 600, yDistance: -400, gestureSourceType: 'touch' }); await shot('scrolled mode screen');
  await press('Start'); await find('Draw deck').waitFor({ timeout: 40000 }).catch(() => {}); await page.waitForTimeout(3000);
  if (!(await has('Draw deck'))) { await shot('start did not work'); throw new Error('Start tap did not open the table'); }
  await shot('table'); console.log('TABLE', await mirror(), '\nTEXT', (await text()).slice(0, 500));
  await playGame('G1');
  console.log('after G1 mirror', await mirror());
  // go back to title
  for (const nm of ['Next round', 'Main menu', 'Quit', 'Menu', 'Back', 'Title']) if (await has(nm)) { console.log('press', nm); await press(nm); await shot('after ' + nm); }
  if (left() > 240000) {
    if (!(await has('Play'))) { console.log('no Play button now', await mirror()); }
    else {
      await press('Play'); await press('Practice');
      await find('Classic').click({ timeout: 3000 }).catch(() => {});
      // select field
      await press('Rules'); await shot('rules select'); console.log('RULES', await mirror());
      await press('Gin').catch(() => console.log('no Gin option'));
      await shot('gin chosen'); console.log('GIN', await mirror());
      await press('Start'); await find('Draw deck').waitFor({ timeout: 60000 }).catch(() => {});
      await shot('gin table'); await playGame('GIN', { gin: true });
    }
  }
  if (left() > 60000) {
    for (const nm of ['Main menu', 'Back', 'Title']) if (await has(nm)) await press(nm);
    if (await has('Hand History')) { await press('Hand History'); await shot('history'); console.log('HISTORY', await mirror()); await press('Back'); }
    if (await has('Journey 1/9') || (await mirror()).includes('Journey 1')) {
      const nm = (await mirror()).match(/Journey 1\/\d+/)?.[0]; if (nm) { await press(nm); await shot('journey'); console.log('JOURNEY', await mirror(), '\n', (await text()).slice(0, 500)); }
    }
  }
} catch (e) { console.log('FAIL', e.message.split('\n')[0]); await shot('failed'); console.log('MIRROR', await mirror(), '\nTEXT', (await text()).slice(0, 600)); }
await close(); server.close(); process.exit(0);
