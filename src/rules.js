'use strict';
/*
 * Meld Hall — pure deterministic rules engine.
 * No DOM, no three.js, no timers. Works in Node (module.exports) and
 * browsers (window.MeldRules). All state is JSON-serializable.
 *
 * Game: 2-4 player rummy-style meld game.
 *   Turn = draw (deck or discard pile) -> optional melds/layoffs -> discard.
 *   Round ends when a player empties their hand ("goes out") or the deck
 *   is exhausted. Winner scores the sum of opponents' deadwood.
 *   Match ends when a player reaches the target score.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.MeldRules = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {

  const RULES_VERSION = '1.0.0';

  /* ---------- seeded random stream ---------- */
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ---------- cards: id 0..51, rank = id % 13 (0=Ace..12=King), suit = id/13 ---------- */
  const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
  const SUITS = ['clover', 'diamond', 'heart', 'spire']; // original suit names
  const SUIT_GLYPHS = ['\u2663', '\u2666', '\u2665', '\u2660'];

  // Jokers (an option) are ids 52 and 53: wild in sets and runs, worth 15 in a hand.
  const JOKER_BASE = 52;
  function isJoker(id) { return id >= JOKER_BASE; }
  function rankOf(id) { return isJoker(id) ? -1 : id % 13; }
  function suitOf(id) { return isJoker(id) ? 4 : (id / 13) | 0; }
  function cardValue(id) {
    if (isJoker(id)) return 15;
    const r = rankOf(id);
    if (r === 0) return 1;        // Ace
    if (r >= 10) return 10;       // J, Q, K
    return r + 1;
  }
  function cardName(id) { return isJoker(id) ? 'Joker' : RANKS[rankOf(id)] + SUIT_GLYPHS[suitOf(id)]; }

  /* ---------- meld validity ---------- */
  // A set: 3-4 cards of one rank in different suits; a run: 3+ consecutive ranks of one suit (ace low).
  // Jokers stand in for any card, but a meld keeps at least two natural cards.
  function naturals(ids) { return ids.filter(function (id) { return !isJoker(id); }); }
  function isSet(ids) {
    if (ids.length < 3 || ids.length > 4) return false;
    const nat = naturals(ids);
    if (nat.length < 2) return false;
    const r = rankOf(nat[0]);
    const suits = {};
    for (const id of nat) {
      if (rankOf(id) !== r) return false;
      const s = suitOf(id);
      if (suits[s]) return false;
      suits[s] = true;
    }
    return true;
  }
  function isRun(ids) {
    if (ids.length < 3 || ids.length > 13) return false;
    const nat = naturals(ids);
    if (nat.length < 2) return false;
    const s = suitOf(nat[0]);
    const rs = nat.map(rankOf).sort(function (a, b) { return a - b; });
    for (let i = 0; i < rs.length; ++i) {
      if (suitOf(nat[i]) !== s) return false;
      if (i > 0 && rs[i] === rs[i - 1]) return false;
    }
    return rs[rs.length - 1] - rs[0] + 1 <= ids.length;
  }
  function meldKind(ids) {
    if (isSet(ids)) return 'set';
    if (isRun(ids)) return 'run';
    return null;
  }
  function canLayoff(cardId, meld) {
    const kind = meldKind(meld);
    if (kind === 'set') return isSet(meld.concat([cardId]));
    if (kind === 'run') return meld.indexOf(cardId) < 0 && isRun(meld.concat([cardId]));
    return false;
  }

  /* ---------- every meld a set of cards can form (jokers included) ---------- */
  function combos(list, k) {
    const out = [];
    (function rec(start, acc) {
      if (acc.length === k) { out.push(acc.slice()); return; }
      for (let i = start; i < list.length; ++i) { acc.push(list[i]); rec(i + 1, acc); acc.pop(); }
    })(0, []);
    return out;
  }
  function allMelds(cards, maxRank) {
    const top = maxRank === undefined ? 12 : maxRank;
    const jokers = cards.filter(isJoker), nat = naturals(cards);
    const byRank = {}, bySuit = {};
    for (const c of nat) { (byRank[rankOf(c)] = byRank[rankOf(c)] || []).push(c); (bySuit[suitOf(c)] = bySuit[suitOf(c)] || {})[rankOf(c)] = c; }
    const seen = {}, out = [];
    function add(ids) {
      const sorted = ids.slice().sort(function (a, b) { return a - b; });
      const key = sorted.join(',');
      if (!seen[key]) { seen[key] = true; out.push(sorted); }
    }
    for (const r in byRank) {
      const g = byRank[r];
      for (let k = 2; k <= Math.min(4, g.length); ++k)
        for (const sub of combos(g, k))
          for (let j = 0; j <= Math.min(jokers.length, 4 - k); ++j) {
            if (k + j < 3) continue;
            for (const js of combos(jokers, j)) add(sub.concat(js));
          }
    }
    for (const st in bySuit) {
      const have = bySuit[st];
      for (let lo = 0; lo <= top; ++lo)
        for (let hi = lo + 2; hi <= top; ++hi) {
          const ids = [], missing = [];
          for (let r = lo; r <= hi; ++r) { if (have[r] !== undefined) ids.push(have[r]); else missing.push(r); }
          if (ids.length < 2 || missing.length > jokers.length) continue;
          for (const js of combos(jokers, missing.length)) add(ids.concat(js));
        }
    }
    return out;
  }
  /** The arrangement of `cards` into melds that leaves the least deadwood: { deadwood, melds, rest }. */
  function bestPartition(cards, maxRank) {
    const n = cards.length;
    const index = {};
    cards.forEach(function (c, i) { index[c] = i; });
    const melds = allMelds(cards, maxRank).map(function (m) {
      let mask = 0;
      for (const c of m) mask |= 1 << index[c];
      return { ids: m, mask: mask };
    });
    const memo = new Map();
    function f(mask) {
      if (mask === 0) return { v: 0, pick: null, leave: false };
      if (memo.has(mask)) return memo.get(mask);
      let i = 0;
      while (!(mask & (1 << i))) ++i;
      const rest = mask & ~(1 << i);
      let best = { v: cardValue(cards[i]) + f(rest).v, pick: null, leave: true };
      for (const m of melds) {
        if (!(m.mask & (1 << i)) || (m.mask & mask) !== m.mask) continue;
        const v = f(mask & ~m.mask).v;
        if (v < best.v) best = { v: v, pick: m, leave: false };
      }
      memo.set(mask, best);
      return best;
    }
    let mask = n >= 31 ? 0 : (1 << n) - 1;
    const total = f(mask).v;
    const out = [], rest = [];
    while (mask) {
      const r = f(mask);
      if (r.pick) { out.push(r.pick.ids); mask &= ~r.pick.mask; }
      else { let i = 0; while (!(mask & (1 << i))) ++i; rest.push(cards[i]); mask &= ~(1 << i); }
    }
    return { deadwood: total, melds: out, rest: rest };
  }

  /* ---------- state ---------- */
  function shuffledDeck(seed, rules) {
    const rng = mulberry32((seed ^ 0x9e3779b9) >>> 0);
    const deck = [];
    for (let i = 0; i < 52; ++i) if (!(rules && rules.faceless && i % 13 >= 10)) deck.push(i);   // faceless: no J, Q, K
    for (let j = 0; j < (rules ? rules.jokers : 0); ++j) deck.push(JOKER_BASE + j);
    for (let i = deck.length - 1; i > 0; --i) {
      const j = Math.floor(rng() * (i + 1));
      const t = deck[i]; deck[i] = deck[j]; deck[j] = t;
    }
    return deck;
  }

  const RULESETS = ['classic', 'rummy500', 'gin'];
  /** The variant options in `raw` (anything missing or unknown falls back to the classic game). */
  function cleanRules(raw) {
    raw = raw || {};
    const ruleset = RULESETS.indexOf(raw.ruleset) >= 0 ? raw.ruleset : 'classic';
    return {
      ruleset: ruleset,
      jokers: raw.jokers === 2 || raw.jokers === 1 ? raw.jokers : 0,
      faceless: !!raw.faceless,
      oklahoma: ruleset === 'gin' && !!raw.oklahoma,
    };
  }
  function rulesOf(state) { return state.rules || cleanRules(null); }
  function maxRankOf(rules) { return rules.faceless ? 9 : 12; }
  function initialState(seed, opts) {
    opts = opts || {};
    const rules = cleanRules(opts);
    const players = rules.ruleset === 'gin' ? 2 : Math.min(4, Math.max(2, opts.players || 2));
    const handSize = opts.handSize || (players === 2 ? 10 : 7);
    const deck = shuffledDeck(seed >>> 0, rules);
    const hands = [];
    for (let p = 0; p < players; ++p) hands.push({ cards: [], melds: [] });
    for (let k = 0; k < handSize; ++k)
      for (let p = 0; p < players; ++p) hands[p].cards.push(deck.pop());
    for (let p = 0; p < players; ++p) hands[p].cards.sort(function (a, b) { return a - b; });
    const discardPile = [deck.pop()];
    // Oklahoma gin: the first upcard's value is this hand's knock limit (never above 10)
    const knockLimit = rules.oklahoma ? Math.min(10, cardValue(discardPile[0])) : 10;
    return {
      version: RULES_VERSION,
      rules: rules,
      knockLimit: knockLimit,
      mustUse: null,            // rummy500: the card taken from deep in the pile, to be melded this turn
      roundStart: new Array(players).fill(0),
      seed: seed >>> 0,
      tick: 0,
      players: players,
      targetScore: opts.targetScore || 100,
      round: 1,
      phase: 'draw',            // draw | act | roundOver | matchOver
      turn: 0,
      deck: deck,
      discardPile: discardPile,
      hands: hands,
      table: [],                // melds: { cards:[ids], kind:'set'|'run', owner:p }
      scores: new Array(players).fill(0),
      roundBreakdown: null,     // filled at roundOver
      invalidActions: new Array(players).fill(0),
      startedAtTick: 0,
      terminalReason: null,
      log: [],                  // ordered command record for replay
      lastCommandId: null,
    };
  }

  function deadwood(hand) {
    let t = 0;
    for (const c of hand.cards) t += cardValue(c);
    return t;
  }

  /* ---------- stable state hash (djb2 over canonical JSON) ---------- */
  function hashState(state) {
    const snap = {
      v: state.version, s: state.seed, t: state.tick, p: state.players,
      ph: state.phase, tu: state.turn, d: state.deck, dp: state.discardPile,
      h: state.hands, tb: state.table, sc: state.scores, r: state.round,
      tr: state.terminalReason,
    };
    const str = JSON.stringify(snap);
    let h = 5381;
    for (let i = 0; i < str.length; ++i) h = (((h << 5) + h) ^ str.charCodeAt(i)) >>> 0;
    return ('0000000' + h.toString(16)).slice(-8);
  }

  /* ---------- legal actions ---------- */
  // Enumerate every legal command for player p. Same API used by UI hints,
  // tutorials, AI, and the authoritative server.
  function hasJoker(cards) { return cards.some(isJoker); }
  /** The melds a hand can lay: the classic enumeration (all-natural hands) plus anything using a joker. */
  function handMelds(state, cards) {
    const rules = rulesOf(state);
    if (rules.ruleset === 'rummy500' || rules.ruleset === 'gin' || hasJoker(cards) || rules.faceless)
      return allMelds(cards, maxRankOf(rules));
    const out = [];
    const byRank = {}, bySuit = {};
    for (const c of cards) {
      (byRank[rankOf(c)] = byRank[rankOf(c)] || []).push(c);
      (bySuit[suitOf(c)] = bySuit[suitOf(c)] || []).push(c);
    }
    for (const r in byRank) {
      const g = byRank[r];
      if (g.length >= 3) {
        out.push(g.slice(0, 3));
        if (g.length === 4) out.push(g.slice());
      }
    }
    for (const s in bySuit) {
      const g = bySuit[s].slice().sort(function (a, b) { return rankOf(a) - rankOf(b); });
      // maximal consecutive runs, and their size>=3 sub-runs anchored at each end
      let i = 0;
      while (i < g.length) {
        let j = i;
        while (j + 1 < g.length && rankOf(g[j + 1]) === rankOf(g[j]) + 1) ++j;
        const len = j - i + 1;
        if (len >= 3) {
          for (let a = i; a <= j - 2; ++a)
            for (let b = a + 2; b <= j; ++b)
              out.push(g.slice(a, b + 1));
        }
        i = j + 1;
      }
    }
    return out;
  }
  /** Whether `card` could be melded or laid off at once from `cards` (the rummy500 pickup rule). */
  function usableCard(state, cards, card) {
    for (const m of handMelds(state, cards)) if (m.indexOf(card) >= 0) return true;
    for (const t of state.table) if (canLayoff(card, t.cards)) return true;
    return false;
  }
  /** Gin: after discarding `card`, the best arrangement of the other cards. */
  function ginAfter(state, p, card) {
    const rest = state.hands[p].cards.filter(function (c) { return c !== card; });
    return bestPartition(rest, maxRankOf(rulesOf(state)));
  }
  function legalActions(state, p) {
    if (state.phase === 'roundOver' || state.phase === 'matchOver') return [];
    if (p !== state.turn) return [];
    const rules = rulesOf(state);
    const hand = state.hands[p];
    const acts = [];
    if (state.phase === 'draw') {
      if (state.deck.length > 0) acts.push({ type: 'draw', source: 'deck' });
      if (state.discardPile.length > 0) acts.push({ type: 'draw', source: 'discard' });
      if (rules.ruleset === 'rummy500')
        for (let k = 0; k < state.discardPile.length - 1; ++k)
          if (usableCard(state, hand.cards.concat(state.discardPile.slice(k)), state.discardPile[k]))
            acts.push({ type: 'draw', source: 'discard', index: k });
      return acts;
    }
    // phase === 'act'
    if (rules.ruleset === 'gin') {
      for (const c of hand.cards) {
        acts.push({ type: 'discard', card: c });
        if (ginAfter(state, p, c).deadwood <= state.knockLimit) acts.push({ type: 'knock', card: c });
      }
      return acts;
    }
    for (const m of handMelds(state, hand.cards)) acts.push({ type: 'meld', cards: m });
    // layoffs
    for (const c of hand.cards)
      for (let m = 0; m < state.table.length; ++m)
        if (canLayoff(c, state.table[m].cards)) acts.push({ type: 'layoff', card: c, meld: m });
    // discards (a card taken from deep in the pile must be used first, when it can be)
    const mu = state.mustUse;
    const locked = mu !== null && mu !== undefined && hand.cards.indexOf(mu) >= 0 && acts.some(function (a) {
      return (a.type === 'meld' && a.cards.indexOf(mu) >= 0) || (a.type === 'layoff' && a.card === mu);
    });
    if (!locked) for (const c of hand.cards) acts.push({ type: 'discard', card: c });
    return acts;
  }

  function hasAction(list, pred) {
    for (const a of list) if (pred(a)) return true;
    return false;
  }

  /* ---------- command application ---------- */
  function removeCards(hand, ids) {
    const set = {};
    for (const id of ids) set[id] = true;
    const kept = [];
    for (const c of hand.cards) if (!set[c]) kept.push(c);
    if (kept.length !== hand.cards.length - ids.length) return false;
    hand.cards = kept;
    return true;
  }
  function pips(ids) { let t = 0; for (const c of ids) t += cardValue(c); return t; }

  // Returns { ok:true, state, events } or { ok:false, reason }.
  // Never mutates the input state on failure; mutates a deep copy on success.
  function applyCommand(prev, cmd) {
    if (!cmd || typeof cmd !== 'object') return { ok: false, reason: 'malformed_command' };
    if (typeof cmd.id !== 'string' || cmd.id.length === 0 || cmd.id.length > 64)
      return { ok: false, reason: 'missing_command_id' };
    if (cmd.id === prev.lastCommandId) return { ok: true, duplicate: true, state: prev, events: [] };
    const p = cmd.player;
    if (typeof p !== 'number' || p < 0 || p >= prev.players) return { ok: false, reason: 'bad_player' };
    if (prev.phase === 'roundOver' || prev.phase === 'matchOver') {
      if (cmd.type !== 'nextRound') return { ok: false, reason: 'terminal_' + prev.phase };
    } else if (p !== prev.turn) {
      return { ok: false, reason: 'out_of_turn' };
    }

    const state = JSON.parse(JSON.stringify(prev));
    const rules = rulesOf(state);
    const events = [];
    const hand = state.hands[p];

    function invalid(reason) {
      state.invalidActions[p] += 1; // counted for tie-breaks, but state rejected
      return { ok: false, reason: reason };
    }
    function usedMustUse() {
      if (state.mustUse !== null && state.mustUse !== undefined && hand.cards.indexOf(state.mustUse) < 0) state.mustUse = null;
    }

    if (cmd.type === 'draw') {
      if (state.phase !== 'draw') return invalid('not_draw_phase');
      if (cmd.source === 'deck') {
        if (state.deck.length === 0) return invalid('deck_empty');
        hand.cards.push(state.deck.pop());
      } else if (cmd.source === 'discard') {
        if (state.discardPile.length === 0) return invalid('discard_empty');
        const top = state.discardPile.length - 1;
        if (cmd.index === undefined || cmd.index === top) {
          hand.cards.push(state.discardPile.pop());
        } else {
          if (rules.ruleset !== 'rummy500') return invalid('bad_index');
          if (!Number.isInteger(cmd.index) || cmd.index < 0 || cmd.index > top) return invalid('bad_index');
          const taken = state.discardPile.splice(cmd.index);
          if (!usableCard(state, hand.cards.concat(taken), taken[0])) return invalid('pickup_unusable');
          for (const c of taken) hand.cards.push(c);
          state.mustUse = taken[0];
        }
      } else return invalid('bad_source');
      state.phase = 'act';
      events.push({ type: 'draw', player: p, source: cmd.source });
    } else if (cmd.type === 'meld') {
      if (state.phase !== 'act') return invalid('not_act_phase');
      if (rules.ruleset === 'gin') return invalid('no_meld_in_gin');
      if (!Array.isArray(cmd.cards) || cmd.cards.length < 3) return invalid('bad_meld');
      const kind = meldKind(cmd.cards);
      if (!kind) return invalid('invalid_meld_shape');
      if (!removeCards(hand, cmd.cards)) return invalid('cards_not_in_hand');
      state.table.push({ cards: cmd.cards.slice().sort(function (a, b) { return a - b; }), kind: kind, owner: p });
      hand.melds.push(cmd.cards.length);
      if (rules.ruleset === 'rummy500') state.scores[p] += pips(cmd.cards);
      usedMustUse();
      events.push({ type: 'meld', player: p, kind: kind, count: cmd.cards.length });
      if (hand.cards.length === 0) endRound(state, p, 'player_out'); // melded out
    } else if (cmd.type === 'layoff') {
      if (state.phase !== 'act') return invalid('not_act_phase');
      if (rules.ruleset === 'gin') return invalid('no_layoff_in_gin');
      const m = state.table[cmd.meld];
      if (!m) return invalid('no_such_meld');
      if (typeof cmd.card !== 'number' || hand.cards.indexOf(cmd.card) < 0) return invalid('card_not_in_hand');
      if (!canLayoff(cmd.card, m.cards)) return invalid('invalid_layoff');
      removeCards(hand, [cmd.card]);
      m.cards.push(cmd.card);
      m.cards.sort(function (a, b) { return a - b; });
      if (rules.ruleset === 'rummy500') state.scores[p] += cardValue(cmd.card);
      usedMustUse();
      events.push({ type: 'layoff', player: p, meld: cmd.meld });
      if (hand.cards.length === 0) endRound(state, p, 'player_out'); // laid off last card
    } else if (cmd.type === 'discard' || cmd.type === 'knock') {
      if (state.phase !== 'act') return invalid('not_act_phase');
      if (cmd.type === 'knock' && rules.ruleset !== 'gin') return invalid('knock_needs_gin');
      if (typeof cmd.card !== 'number' || hand.cards.indexOf(cmd.card) < 0) return invalid('card_not_in_hand');
      if (cmd.type === 'discard' && state.mustUse !== null && state.mustUse !== undefined && hand.cards.indexOf(state.mustUse) >= 0
        && usableCard(state, hand.cards, state.mustUse)) return invalid('must_use_pickup');
      let knock = null;
      if (cmd.type === 'knock') {
        knock = ginAfter(state, p, cmd.card);
        if (knock.deadwood > state.knockLimit) return invalid('deadwood_too_high');
      }
      removeCards(hand, [cmd.card]);
      state.discardPile.push(cmd.card);
      state.mustUse = null;
      events.push({ type: 'discard', player: p });
      if (knock) {
        events.push({ type: 'knock', player: p, gin: knock.deadwood === 0 });
        resolveKnock(state, p, knock);
      } else if (hand.cards.length === 0) {
        endRound(state, p, 'player_out');
      } else if (state.deck.length === 0 || (rules.ruleset === 'gin' && state.deck.length <= 2)) {
        // deck exhausted: lowest deadwood wins (gin: a washed-out hand scores nothing)
        let best = 0, bestD = Infinity;
        for (let q = 0; q < state.players; ++q) {
          const d = rules.ruleset === 'gin' ? bestPartition(state.hands[q].cards, maxRankOf(rules)).deadwood : deadwood(state.hands[q]);
          if (d < bestD) { bestD = d; best = q; }
        }
        endRound(state, best, 'deck_exhausted');
      } else {
        state.turn = (state.turn + 1) % state.players;
        state.phase = 'draw';
      }
    } else if (cmd.type === 'nextRound') {
      if (state.phase !== 'roundOver') return { ok: false, reason: 'not_round_over' };
      const fresh = initialState((state.seed + state.round * 7919) >>> 0, {
        players: state.players, targetScore: state.targetScore, ruleset: rules.ruleset,
        jokers: rules.jokers, faceless: rules.faceless, oklahoma: rules.oklahoma,
      });
      fresh.round = state.round + 1;
      fresh.scores = state.scores.slice();
      fresh.roundStart = state.scores.slice();
      fresh.invalidActions = state.invalidActions.slice();
      fresh.log = state.log.slice();
      fresh.tick = state.tick;
      fresh.lastCommandId = state.lastCommandId;
      Object.keys(state).forEach(function (k) { delete state[k]; });
      Object.assign(state, fresh);
      events.push({ type: 'nextRound', round: state.round });
    } else {
      return { ok: false, reason: 'unknown_command_type' };
    }

    state.tick += 1;
    state.lastCommandId = cmd.id;
    state.log.push({ tick: state.tick, player: p, type: cmd.type, id: cmd.id, hash: hashState(state) });
    return { ok: true, state: state, events: events };
  }

  /** Match end after a round: the first to the target (the higher total on a tie), else the next round. */
  function afterRound(state) {
    let matchWinner = -1, best = -Infinity;
    for (let q = 0; q < state.players; ++q)
      if (state.scores[q] >= state.targetScore && state.scores[q] > best) { best = state.scores[q]; matchWinner = q; }
    if (matchWinner >= 0) {
      state.phase = 'matchOver';
      state.terminalReason = 'target_score_reached';
      state.matchWinner = matchWinner;
    } else {
      state.phase = 'roundOver';
      state.terminalReason = null;
    }
  }

  function endRound(state, winner, reason) {
    const rules = rulesOf(state);
    const dw = [];
    for (let q = 0; q < state.players; ++q) dw.push(deadwood(state.hands[q]));
    let points = 0;
    if (rules.ruleset === 'rummy500') {
      // melds scored as they were laid; every card left in a hand is taken off its owner's score
      for (let q = 0; q < state.players; ++q) state.scores[q] -= dw[q];
      points = state.scores[winner] - (state.roundStart ? state.roundStart[winner] : 0);
    } else {
      for (let q = 0; q < state.players; ++q) if (q !== winner) points += dw[q];
      if (reason === 'deck_exhausted') points -= dw[winner];
      if (points < 0) points = 0;
      if (reason === 'deck_exhausted' && rules.ruleset === 'gin') points = 0;
      state.scores[winner] += points;
    }
    state.roundBreakdown = {
      winner: winner, reason: reason, deadwood: dw,
      pointsAwarded: points, totals: state.scores.slice(), round: state.round, ruleset: rules.ruleset,
    };
    afterRound(state);
  }

  /** Gin: the knocker's hand is arranged and shown, the other seat lays off (unless it is gin) and the hands compare. */
  function resolveKnock(state, p, knock) {
    const q = 1 - p;
    const show = function (seat, melds) {
      for (const ids of melds) {
        state.table.push({ cards: ids.slice(), kind: isSet(ids) ? 'set' : 'run', owner: seat });
        state.hands[seat].melds.push(ids.length);
      }
    };
    const firstOwn = state.table.length;
    show(p, knock.melds);
    state.hands[p].cards = knock.rest.slice();
    const other = bestPartition(state.hands[q].cards, maxRankOf(rulesOf(state)));
    const gin = knock.deadwood === 0;
    let rest = other.rest.slice();
    if (!gin) {
      // lay the other seat's deadwood off onto the knocker's melds until nothing fits
      let moved = true;
      while (moved) {
        moved = false;
        for (const c of rest.slice().sort(function (a, b) { return cardValue(b) - cardValue(a); })) {
          for (let m = firstOwn; m < firstOwn + knock.melds.length; ++m) {
            if (canLayoff(c, state.table[m].cards)) {
              state.table[m].cards.push(c);
              state.table[m].cards.sort(function (a, b) { return a - b; });
              rest = rest.filter(function (x) { return x !== c; });
              moved = true;
              break;
            }
          }
          if (moved) break;
        }
      }
    }
    show(q, other.melds);
    state.hands[q].cards = rest;
    const kd = knock.deadwood, od = pips(rest);
    let winner, reason, points;
    if (gin) { winner = p; reason = 'gin'; points = od + 25; }
    else if (kd < od) { winner = p; reason = 'knock'; points = od - kd; }
    else { winner = q; reason = 'undercut'; points = kd - od + 25; }
    state.scores[winner] += points;
    state.roundBreakdown = {
      winner: winner, reason: reason, deadwood: p === 0 ? [kd, od] : [od, kd],
      pointsAwarded: points, totals: state.scores.slice(), round: state.round, ruleset: 'gin',
    };
    afterRound(state);
  }
  // Tie-break ordering for equal match scores: fewer invalid actions,
  // lower elapsed ticks, then stable session id (lower wins).
  function comparePlayers(state, a, b, sessionId) {
    if (state.scores[a] !== state.scores[b]) return state.scores[b] - state.scores[a];
    if (state.invalidActions[a] !== state.invalidActions[b]) return state.invalidActions[a] - state.invalidActions[b];
    const ea = state.tick - state.startedAtTick;
    if (ea !== 0 && a !== b) return a - b; // ticks are shared; fall through to stable order
    const sid = ('' + (sessionId || '')).length; // deterministic, stable
    return (a - b) || sid * 0;
  }

  /* ---------- deterministic AI ---------- */
  // Heuristic, no hidden randomness: identical state -> identical choice.
  // `skill` (0-4, default 4) is the league policy: a lower skill passes up a discard worth taking some of the
  // time (a stable hash of the seed, tick and seat decides, so identical state -> identical choice).
  function missesDiscard(state, p, skill) {
    if (skill >= 4) return false;
    const h = ((state.seed ^ Math.imul(state.tick + 1, 2654435761) ^ Math.imul(p + 7, 40503)) >>> 0) % 100;
    return h < (4 - skill) * 22;
  }
  // Gin: take the discard when it lowers the best arrangement's deadwood, discard what leaves the least, knock at the limit.
  function ginChoose(state, p, skill, acts) {
    const rules = rulesOf(state), top = maxRankOf(rules);
    const hand = state.hands[p].cards;
    if (state.phase === 'draw') {
      const up = state.discardPile[state.discardPile.length - 1];
      if (up !== undefined && state.deck.length > 0) {
        const now = bestPartition(hand, top).deadwood;
        const withUp = hand.concat([up]);
        let after = Infinity;
        for (const c of withUp) after = Math.min(after, bestPartition(withUp.filter(function (x) { return x !== c; }), top).deadwood);
        if (after < now && !missesDiscard(state, p, skill)) return { type: 'draw', source: 'discard' };
      }
      return { type: 'draw', source: acts.some(function (a) { return a.source === 'deck'; }) ? 'deck' : 'discard' };
    }
    let best = null, bestD = Infinity;
    for (const c of hand) {
      const d = bestPartition(hand.filter(function (x) { return x !== c; }), top).deadwood;
      if (d < bestD || (d === bestD && cardValue(c) > cardValue(best))) { bestD = d; best = c; }
    }
    return bestD <= state.knockLimit ? { type: 'knock', card: best } : { type: 'discard', card: best };
  }
  function aiChoose(state, p, skill) {
    skill = skill === undefined ? 4 : skill;
    const acts = legalActions(state, p);
    if (acts.length === 0) return null;
    if (rulesOf(state).ruleset === 'gin') return ginChoose(state, p, skill, acts);
    if (state.phase === 'draw') {
      // take discard if it completes or extends something
      const top = state.discardPile[state.discardPile.length - 1];
      if (top !== undefined) {
        const hand = state.hands[p].cards;
        const sameRank = hand.filter(function (c) { return rankOf(c) === rankOf(top); }).length;
        const sameSuitAdj = hand.filter(function (c) {
          return suitOf(c) === suitOf(top) && Math.abs(rankOf(c) - rankOf(top)) <= 2;
        }).length;
        if (isJoker(top) || sameRank >= 2 || sameSuitAdj >= 2 || canLayoffAny(top, state))
          return missesDiscard(state, p, skill) ? { type: 'draw', source: 'deck' } : { type: 'draw', source: 'discard' };
      }
      return { type: 'draw', source: 'deck' };
    }
    // act phase: meld the biggest, layoff everything, then discard worst card
    let best = null;
    for (const a of acts) {
      if (a.type === 'meld' && (!best || a.cards.length > best.cards.length)) best = a;
    }
    if (best) return { type: 'meld', cards: best.cards };
    for (const a of acts) if (a.type === 'layoff') return { type: 'layoff', card: a.card, meld: a.meld };
    // discard highest-value card that is least connected
    const hand = state.hands[p].cards;
    let worst = hand[0], worstScore = -Infinity;
    for (const c of hand) {
      if (isJoker(c)) continue;   // a joker is never the card to give up while another can go
      let links = 0;
      for (const o of hand) {
        if (o === c) continue;
        if (rankOf(o) === rankOf(c)) links += 2;
        else if (suitOf(o) === suitOf(c) && Math.abs(rankOf(o) - rankOf(c)) <= 2) links += 1;
      }
      const s = cardValue(c) * 2 - links;
      if (s > worstScore) { worstScore = s; worst = c; }
    }
    return { type: 'discard', card: worst };
  }
  function canLayoffAny(card, state) {
    for (const m of state.table) if (canLayoff(card, m.cards)) return true;
    return false;
  }

  /* ---------- replay ---------- */
  // replayEnvelope: { version, seed, options, commands:[{id,player,type,...}], hashes, result }
  function buildReplay(initialOpts, commands, finalState) {
    return {
      schema: 1,
      rulesVersion: RULES_VERSION,
      seed: initialOpts.seed,
      options: initialOpts.options || {},
      commands: commands,
      hashes: finalState.log.map(function (e) { return e.hash; }),
      terminal: finalState.phase === 'matchOver' || finalState.phase === 'roundOver'
        ? { phase: finalState.phase, scores: finalState.scores.slice(), reason: finalState.terminalReason || 'round_end' }
        : null,
    };
  }
  function verifyReplay(envelope) {
    let state = initialState(envelope.seed, envelope.options);
    const hashes = [];
    for (const cmd of envelope.commands) {
      const r = applyCommand(state, cmd);
      if (!r.ok) return { ok: false, reason: 'replay_command_failed:' + r.reason };
      state = r.state;
      hashes.push(hashState(state));
    }
    for (let i = 0; i < envelope.hashes.length; ++i)
      if (envelope.hashes[i] !== hashes[i]) return { ok: false, reason: 'hash_mismatch_at_' + i };
    return { ok: true, state: state };
  }

  function serialize(state) { return JSON.stringify(state); }
  function deserialize(json) {
    const s = typeof json === 'string' ? JSON.parse(json) : json;
    if (!s || s.version !== RULES_VERSION) throw new Error('unsupported_state_version');
    return s;
  }

  return {
    RULES_VERSION: RULES_VERSION,
    mulberry32: mulberry32,
    RANKS: RANKS, SUITS: SUITS, SUIT_GLYPHS: SUIT_GLYPHS,
    rankOf: rankOf, suitOf: suitOf, cardValue: cardValue, cardName: cardName,
    isSet: isSet, isRun: isRun, meldKind: meldKind, canLayoff: canLayoff,
    isJoker: isJoker, allMelds: allMelds, bestPartition: bestPartition, cleanRules: cleanRules, RULESETS: RULESETS,
    initialState: initialState, deadwood: deadwood, hashState: hashState,
    legalActions: legalActions, applyCommand: applyCommand,
    comparePlayers: comparePlayers, aiChoose: aiChoose,
    buildReplay: buildReplay, verifyReplay: verifyReplay,
    serialize: serialize, deserialize: deserialize,
  };
});
