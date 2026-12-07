// The save document and the game's options (src/store.js): the browser
// build's cloud slot migrates, two devices' progress merges without losing
// either side's, session.js's checksummed envelope round-trips through the
// engine client's localStorage stand-in, and only valid options are kept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Store = require('../src/store.js');
const Session = require('../src/session.js');

test('the browser build\'s cloud slot (plain progress JSON) reads as progress', () => {
  const old = { journeyUnlocked: 7, journeyCleared: { stage_01: true }, achievements: { first_out: true }, career: { melds: 30, rounds: 12, winStreak: 1, bestStreak: 3 } };
  const p = Store.readForeign(JSON.stringify(old));
  assert.equal(p.journeyUnlocked, 7);
  assert.deepEqual(p.journeyCleared, { stage_01: true });
  assert.equal(p.career.melds, 30);
  assert.equal(p.masteryCleared, 0, 'missing fields take the defaults');
  assert.equal(Store.readForeign('not json'), null);
  assert.equal(Store.readForeign(null), null);
  assert.equal(Store.readForeign('[1,2]'), null);
});

test('two devices merge: further unlock, union of clears and achievements, larger counters', () => {
  const a = { journeyUnlocked: 3, journeyCleared: { stage_01: true }, achievements: { first_out: true }, dailiesPlayed: { d1: true }, masteryCleared: 1, career: { melds: 5, rounds: 9, winStreak: 0, bestStreak: 2 } };
  const b = { journeyUnlocked: 5, journeyCleared: { stage_02: true }, achievements: { meld_master: true }, dailiesPlayed: { d2: true }, masteryCleared: 0, career: { melds: 25, rounds: 4, winStreak: 2, bestStreak: 2 } };
  const m = Store.mergeProgress(a, b);
  assert.equal(m.journeyUnlocked, 5);
  assert.deepEqual(Object.keys(m.journeyCleared).sort(), ['stage_01', 'stage_02']);
  assert.deepEqual(Object.keys(m.achievements).sort(), ['first_out', 'meld_master']);
  assert.deepEqual(Object.keys(m.dailiesPlayed).sort(), ['d1', 'd2']);
  assert.equal(m.masteryCleared, 1);
  assert.deepEqual(m.career, { melds: 25, rounds: 9, winStreak: 2, bestStreak: 2 });
  assert.ok(Store.same(Store.mergeProgress(m, a), m), 'merging again changes nothing');
  assert.ok(Store.same(Store.mergeProgress(null, a), Store.mergeProgress(a, null)));
});

test('session.js reads and writes progress through the envelope the stand-in keeps', () => {
  let saved = Store.normalize(null);
  globalThis.localStorage = {
    getItem: (k) => (k === 'meldhall.save.v1' ? Store.wrap(saved) : null),
    setItem: (k, v) => { if (k === 'meldhall.save.v1') saved = Store.normalize(Store.unwrap(v)); },
  };
  try {
    const p = Session.loadProgress();
    p.journeyUnlocked = 4;
    Session.saveProgress(p);
    assert.equal(saved.journeyUnlocked, 4);
    assert.equal(Session.loadProgress().journeyUnlocked, 4);
    assert.equal(Store.unwrap('{"v":1,"data":{},"checksum":1}'), null, 'a bad checksum is refused');
  } finally { delete globalThis.localStorage; }
});

test('options: only valid values are kept; the browser build\'s settings keys are all removed', () => {
  assert.deepEqual(Store.pickOptions({ captions: false, haptics: 'yes', colorPalette: 'tritanopia', leftHanded: true, tutorialSeen: { lesson_draw: true, x: 1 } }),
    { captions: false, colorPalette: 'tritanopia', leftHanded: true, tutorialSeen: { lesson_draw: true } });
  assert.deepEqual(Store.pickOptions({ colorPalette: 'neon' }), {});
  for (const k of Store.OPTION_KEYS) assert.ok(Store.BROWSER_KEYS.includes(k), k);
  for (const k of ['music', 'graphics', 'ui.language', 'highContrast']) assert.ok(Store.BROWSER_KEYS.includes(k), k);
});

test('deeper statistics: per-mode go-outs, points, deadwood; older saves load; merge keeps the larger', () => {
  const finish = (p, mode, won, reason, deadwood, points) => {
    const s = Session.startPractice({ seed: 1 });
    s.mode = mode;
    s.resultSummary = { phase: 'roundOver', humanWon: won, breakdown: { winner: won ? 0 : 1, reason, deadwood, pointsAwarded: points, totals: [0, 0], round: 1 } };
    Session.applyResultToProgress(p, s);
  };
  const p = Store.normalize({ journeyUnlocked: 3, career: { melds: 4, rounds: 2, winStreak: 0, bestStreak: 0 } });
  assert.deepEqual(p.stats, {}, 'an older save has no stats and still loads');
  finish(p, 'practice', true, 'player_out', [0, 17], 17);
  finish(p, 'practice', false, 'player_out', [9, 0], 9);
  finish(p, 'daily', true, 'deck_exhausted', [3, 8], 5);
  assert.deepEqual(p.stats.practice, { hands: 2, goOuts: 1, points: 17, deadwood: 9 });
  assert.deepEqual(p.stats.daily, { hands: 1, goOuts: 0, points: 5, deadwood: 3 }, 'a deck-out win is not a go-out');
  const q = Store.normalize(Store.unwrap(Store.wrap(p)));
  assert.deepEqual(q.stats, p.stats, 'survives the save envelope');
  const other = { stats: { practice: { hands: 5, goOuts: 0, points: 1, deadwood: 2 }, bogus: { hands: 9 }, journey: { hands: -1, goOuts: 'x' } } };
  const m = Store.mergeProgress(p, other);
  assert.deepEqual(m.stats.practice, { hands: 5, goOuts: 1, points: 17, deadwood: 9 });
  assert.deepEqual(m.stats.journey, { hands: 0, goOuts: 0, points: 0, deadwood: 0 }, 'invalid counters are dropped');
  assert.equal(m.stats.bogus, undefined);
  assert.deepEqual(Store.mergeProgress(other, p).stats, m.stats, 'merge is order-free');
});

test('finished hands retain the exact score breakdown and merge without duplicating old entries', () => {
  const p = Store.normalize({ journeyUnlocked: 2 });
  const s = Session.startPractice({ seed: 42, players: 2, targetScore: 50 });
  s.state.lastCommandId = 'finish';
  const breakdown = { winner: 0, reason: 'player_out', deadwood: [0, 17], pointsAwarded: 17, totals: [17, 0], round: 1 };
  s.resultSummary = { phase: 'roundOver', humanWon: true, breakdown };
  Session.applyResultToProgress(p, s);
  const [hand] = Store.normalize(Store.unwrap(Store.wrap(p))).handHistory;
  assert.deepEqual(hand, { ...breakdown, id: '16-finish', mode: 'practice', finishedAt: hand.finishedAt, target: 50, ruleset: 'classic' });
  const local = { handHistory: [hand, { id: 'bad' }] };
  const remote = { handHistory: Array.from({ length: 25 }, (_, i) => ({ ...hand, id: `other-${i}`, finishedAt: hand.finishedAt - i - 1 })).concat(hand) };
  const merged = Store.mergeProgress(local, remote).handHistory;
  assert.equal(merged.length, 24);
  assert.deepEqual(merged[0], hand);
  assert.equal(merged.filter((h) => h.id === hand.id).length, 1);
  assert.deepEqual(Store.mergeProgress(remote, local).handHistory, merged);
});

test('league standing: cleaned, and the better one wins a merge', () => {
  assert.deepEqual(Store.normalize({ league: { tier: 9, wins: -1, losses: 'x' } }).league, { tier: 4, wins: 0, losses: 0 });
  const m = Store.mergeProgress({ league: { tier: 1, wins: 1, losses: 0 } }, { league: { tier: 2, wins: 0, losses: 0 } });
  assert.deepEqual(m.league, { tier: 2, wins: 0, losses: 0 });
  assert.equal(Store.normalize(null).savedMatch, null);
});
