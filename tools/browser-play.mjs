// Plays the web package in Chrome on the machine's GPU (~/games/tools/
// gpu-chrome.mjs; GPU_ADAPTER=software for headless SwiftShader), the loader
// index.html that `npm run package` writes, at a desktop viewport, a phone
// (DPR 3) and a phone held sideways (DPR 3). Each opens Journey stage 1 from
// the title and plays its first round to the results,
// the seated player played by the rules' own AI (rules.js aiChoose for seat
// 0, as tools/gen-plays.mjs does): on the desktop by mouse clicks on the
// hand's cards and the tray, the draws by the D key and one by a click on the
// deck on the 3D table; on the phones by finger taps (CDP touch events) on
// the cards, the tray and the deck on the table. Widgets are found through
// the page's accessibility mirror of the engine's UI (getByRole). Screenshots
// of each step go to --shots. Fails on console errors or warnings, the
// runtime's error screen, or a saved hand that differs from the result.
//   node tools/browser-play.mjs [GAME_DIR] [--view NAME] [--shots OUT_DIR] [--webgl2] [--quality LEVEL] [--dpr N]
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync, statSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';

const args = process.argv.slice(2);
const dir = resolve(args[0] && !args[0].startsWith('--') ? args[0] : '.');
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const shots = opt('--shots', null);
const dpr = opt('--dpr', null);

function findPlaywright() {
  const roots = [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))];
  for (const r of roots) {
    const p = join(r, 'node_modules', 'playwright-core');
    if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core');
  }
  throw new Error('playwright-core not found');
}
const { chromium } = findPlaywright();
const require = createRequire(join(dir, 'package.json'));
const R = require('./src/rules.js');
const C = require('./src/content.js');

const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.ts': 'text/plain',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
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
const url = new URL(`http://127.0.0.1:${server.address().port}/`);
if (args.includes('--webgl2')) url.searchParams.set('webgl2', '');
if (opt('--quality', null)) url.searchParams.set('quality', opt('--quality'));

// Journey stage 1's first round, the seated player as the rules' AI.
const stage = C.getStage(0);
const steps = [];
let completed;
{
  let s = R.initialState(stage.seed, { players: stage.players, targetScore: stage.targetScore });
  let n = 0;
  while (s.phase !== 'roundOver' && s.phase !== 'matchOver') {
    const p = s.turn, c = R.aiChoose(s, p);
    c.player = p; c.id = 'c' + n++;
    if (p === 0) {
      if (c.type === 'draw') steps.push(['turn'], ['draw', c.source]);
      else {
        for (const id of c.type === 'meld' ? c.cards : [c.card]) steps.push(['press', `${R.cardName(id)}, value ${R.cardValue(id)}`]);
        steps.push(['press', { meld: 'Meld', layoff: 'Lay off', discard: 'Discard' }[c.type]]);
      }
    }
    s = R.applyCommand(s, c).state;
  }
  completed = s.roundBreakdown;
}
const views = [
  { name: 'desktop', viewport: { width: 1366, height: 768 } },
  { name: 'phone', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 },
  { name: 'landscape', viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 },
];
const requestedView = opt('--view', null);
const selectedViews = requestedView ? views.filter((v) => v.name === requestedView) : views;
if (!selectedViews.length) throw new Error(`Unknown browser view: ${requestedView}`);
const seatName = (seat) => seat === 0 ? 'You' : `Opponent ${seat + 1}`;
const winner = seatName(completed.winner);
const historyLabel = `Journey · Round 1 over · ${winner} +${completed.pointsAwarded}`;

const { launchChrome } = await import(process.env.MELD_CHROME_HELPER || '/home/albert/games/tools/gpu-chrome.mjs');
const { browser, gpu, close } = await launchChrome(chromium);
console.log(`# chrome on ${gpu}`);
let failed = false;
for (const v of selectedViews) {
  const ctx = await browser.newContext({ viewport: v.viewport, isMobile: v.isMobile, hasTouch: v.hasTouch, deviceScaleFactor: dpr ? Number(dpr) : v.deviceScaleFactor });
  const page = await ctx.newPage();
  const cdp = v.hasTouch ? await ctx.newCDPSession(page) : null;
  const problems = [];
  const environment = /^No available adapters\.$|GL Driver Message/;
  page.on('console', (m) => {
    const platformRoute = /\/api\//.test(m.location()?.url ?? '');
    if ((m.type() === 'error' || m.type() === 'warning') && !environment.test(m.text()) && !platformRoute) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('response', (r) => { if (r.status() >= 400 && !/\/api\//.test(r.url())) problems.push(`http ${r.status()}: ${r.url()}`); });
  await page.goto(url.href, { waitUntil: 'load', timeout: 120000 });
  const started = await page.waitForFunction(() => ['running', 'error'].includes(document.documentElement.dataset.starhermit), null, { timeout: 90000 }).then(() => true, () => false);
  await page.waitForTimeout(4000);
  const shot = async (name) => {
    if (!shots) return;
    mkdirSync(shots, { recursive: true });
    await page.screenshot({ path: join(shots, `${v.name}-${name}.png`), timeout: 8500 }).catch((error) => {
      console.log(`  screenshot ${v.name}-${name}: ${String(error.message).split('\n')[0]}`);
    });
  };
  const find = (name) => page.getByRole('button', { name, exact: true }).or(page.getByRole('switch', { name, exact: true })).or(page.getByRole('checkbox', { name, exact: true })).first();
  async function checkScoreRows() {
    await page.getByText('Deadwood', { exact: true }).first().waitFor({ timeout: 15000 });
    const labels = await page.locator('#starhermit-access [data-kind="label"]').allTextContents();
    for (let seat = 0; seat < completed.totals.length; seat++) {
      const name = seatName(seat) + (seat === completed.winner ? ' ★' : '');
      const wanted = [name, String(completed.deadwood[seat]), `${completed.totals[seat]} / ${stage.targetScore}`];
      assert.ok(labels.some((_, i) => wanted.every((label, j) => labels[i + j] === label)), `Missing score row: ${wanted.join(' | ')}`);
    }
  }
  /** A press on a widget (or a table target): the mouse on the desktop, a finger on the phones. */
  const press = async (name) => {
    const el = find(name);
    await el.waitFor({ timeout: 15000 });
    await page.waitForTimeout(1500); // the hand re-lays out after a meld or draw; read the box once it settles
    const b = await el.boundingBox();
    const x = b.x + b.width / 2, y = b.y + b.height / 2;
    if (process.env.DBG) console.log(`  press ${name} box=${JSON.stringify(b)} @${Math.round(x)},${Math.round(y)} ${await el.getAttribute('aria-disabled')} ${await el.getAttribute('disabled')}`);
    if (process.env.MIRROR) await el.evaluate((e) => e.click());
    else if (cdp) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
      await page.waitForTimeout(80);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else { await page.mouse.move(x, y); await page.waitForTimeout(150); await page.mouse.down(); await page.waitForTimeout(80); await page.mouse.up(); }
    await page.waitForTimeout(Number(process.env.SLOW || 500));
  };
  const handSize = () => page.locator('#starhermit-access [aria-label*=", value "]').count();
  const waitHand = async (ok) => { for (let i = 0; i < 80; i++) { if (ok(await handSize())) { await page.waitForTimeout(1000); return; } await page.waitForTimeout(500); } };
  var draws = 0; let reached = false;
  let history = false;
  let step = 'open Journey';
  try {
    await shot('title');
    await press(`Journey 1/${C.STAGES.length}`);
    step = 'wait for the Journey table';
    await find('Draw deck').waitFor({ timeout: 30000 });
    await page.waitForTimeout(2000);
    await shot('table');
    if (process.env.DBG) console.log('  fps3s=' + await page.evaluate(() => new Promise((r) => { let n = 0; const t = performance.now(); const f = () => { n++; if (performance.now() - t < 3000) requestAnimationFrame(f); else r(n); }; requestAnimationFrame(f); })));
    draws = 0;
    for (const [op, a] of steps) {
      step = `draw ${draws + 1}: ${a ?? op}`;
      if (process.env.DBG3) console.log(`  [${Math.round(performance.now() / 1000)}s] ${step} hand=${await handSize()}`);
      if (op === 'turn') await page.getByText('Your turn — draw').first().waitFor({ timeout: 420000 });
      else if (op === 'draw') {
        draws++;
        // the deck on the 3D table (a tap / click through its named target), else the D key or the tray
        const before0 = await handSize();
        if (a === 'deck' && draws === 2) { await press('Deck'); await shot('deck-tapped'); await waitHand((n) => n > before0); }
        else if (a === 'deck' && !cdp) { await page.keyboard.press('KeyD'); await waitHand((n) => n > before0); }
        else {
          // software rendering runs the engine at a few frames a second: wait until the hand shows the drawn card
          const before = await handSize();
          await press(a === 'deck' ? 'Draw deck' : 'Take discard');
          await waitHand((n) => n > before);
        }
      } else { const before = await handSize(); await press(a); if (['Meld', 'Discard', 'Lay off'].includes(a)) await waitHand((n) => n < before); if (process.env.DBG2) console.log(`  after ${a}: ` + (await page.locator('#starhermit-access [aria-label*=", value "]').evaluateAll((e) => e.map((x) => x.getAttribute('aria-label').split(',')[0] + (x.getAttribute('aria-pressed') ?? x.getAttribute('aria-selected') ?? x.getAttribute('aria-checked') ?? '') + '@' + Math.round(x.getBoundingClientRect().x)))).join(' '));
      }
      if (process.env.DBG && draws === 1 && op === 'draw') console.log('  after take: ' + (await page.locator('#starhermit-access [aria-label]').evaluateAll((e) => e.map((x) => x.getAttribute('aria-label')))).join('|'));
      if (draws === 3 && op === 'press' && a === 'Discard') await shot('mid-round');
    }
    step = 'check results';
    await find('Next round').waitFor({ timeout: 240000 });
    await page.waitForTimeout(800);
    await checkScoreRows();
    await shot('results');
    if (!cdp) {
      await press('Next round');
      await page.getByText(/Round 2/).first().waitFor({ timeout: 15000 });
      await shot('round-2');
    }
    reached = true;
    step = 'reload and open history';
    await page.reload({ waitUntil: 'load', timeout: 120000 });
    await page.waitForFunction(() => document.documentElement.dataset.starhermit === 'running', null, { timeout: 90000 });
    await press('Hand History');
    await find(historyLabel).waitFor({ timeout: 15000 });
    assert.equal(await page.getByRole('button', { name: historyLabel, exact: true }).count(), 1);
    await press(historyLabel);
    await page.getByText(`${winner} +${completed.pointsAwarded}`, { exact: true }).waitFor({ timeout: 15000 });
    await checkScoreRows();
    await shot('saved-hand');
    if (cdp) {
      step = 'check rotated history';
      await page.setViewportSize({ width: v.viewport.height, height: v.viewport.width });
      await page.waitForTimeout(1500);
      await checkScoreRows();
      await shot('saved-hand-rotated');
    }
    step = 'go back to list and title';
    await press('Back');
    await find(historyLabel).waitFor({ timeout: 15000 });
    await press('Back');
    await find('Hand History').waitFor({ timeout: 15000 });
    history = true;
  } catch (e) { problems.push(`play (${step}): ${String(e.message || e).split('\n')[0]}`); await shot('failed'); console.log('  text: ' + ((await page.locator('#starhermit-access').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 500))); console.log('  steps: ' + JSON.stringify(steps.slice(0, 10)) + ' draws=' + draws); console.log('  buttons: ' + (await page.locator('#starhermit-access [aria-label]').evaluateAll((e) => e.map((x) => x.getAttribute('aria-label'))).catch(() => [])).join(' | ').slice(0, 600)); }
  const state = await page.evaluate(() => document.documentElement.dataset.starhermit ?? '');
  const ok = started && state === 'running' && problems.length === 0 && reached && history;
  failed ||= !ok;
  console.log(`${ok ? 'ok' : 'not ok'} - ${v.name} played: started=${started} state=${state || '-'} results=${reached} savedHand=${history}`);
  if (ok) console.log(JSON.stringify({ view: v.name, winner, points: completed.pointsAwarded, deadwood: completed.deadwood, totals: completed.totals, target: stage.targetScore, rotated: !!cdp, returnedToTitle: true }));
  for (const p of problems) console.log(`  ${p}`);
  await ctx.close();
}
await close();
server.close();
process.exit(failed ? 1 : 0);
