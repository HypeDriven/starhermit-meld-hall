# Meld Hall — running game design document

**Status:** running spec. Present tense; describes the game as it ships today.
Anything the design wants but the code does not do yet is confined to
"Design intent not yet implemented" at the end.

---

## 1. Overview

**Pitch.** A quiet evening at the community hall card table: draw, build sets and runs,
lay off onto anyone's melds, discard, and be the one holding nothing when the hand ends.

| | |
|---|---|
| Genre | Turn-based rummy-family card game, single-player vs. AI |
| Players | 2–4 seats; the human always holds seat 0, the rest are AI in local play |
| Session | One round 2–4 min; a match to the target score 5–15 min |
| Platforms | StarHermit engine script game (engine 1.72.0, host API 1.71, `engine.minor=71`): played natively by the StarHermit client and in browsers by the engine's web runtime; desktop and phones, portrait and landscape |
| Rendering | The card table on `starhermit:scene` (three.js-like 3D) behind an immediate-mode `starhermit:ui` layer (HUD, rails, action tray, the hand as card buttons, dialogs) |
| Networking | None of its own. The platform (player, cloud save, settings, leaderboards, clock) through `starhermit:platform` / `starhermit:storage`; `score-script.js` is the platform script (leaderboard posting) |

### File map

| Path | Responsibility |
|---|---|
| `starhermit.txt` | Manifest: name, owner, `server=score-script.js`, cover, `launch=index.html`, `engine.*` (entry `native/main.ts`, version 1.72.0, minor 71, capabilities platform/storage/clipboard), `control.*` keys, `engine.group.*` and `engine.gamepad.*` |
| `index.html`, `starhermit-files.json` | The engine's web loader and file index, written by `npm run package` (never edited by hand) |
| `native/main.ts` | Entry module: screen flow, the session's events (sounds, captions, announcements, sparks, results), commands from the tray/hand/chips/keys/pads/table taps, hints, undo, AI pacing on the fixed-step clock, results posting, lifecycle |
| `native/screens.ts` | Every screen and dialog on `starhermit:ui`: title, mode select, play (HUD, rails or sheets, tray, hand), pause and Settings dialogs, How to Play, results; captions, hint line and toast |
| `native/render.ts` | The 3D hall and table on `starhermit:scene`: environment, card atlas UVs, sync from the rules state, picking, framing (`setViewOffset`), particles, the look per graphics tier |
| `native/quality.ts` | The engine-owned effects from `levelSettings()`; the old art presets and budgets keyed by the level's tier |
| `native/audio.ts` | One-shots from `sfx/`, captions, the room tone and chord pad rendered into looping clips |
| `native/platform.ts` | localStorage stand-in for `session.js`, the save (cloud slot, merge, old-save migration), the game's options as engine settings, legacy settings removal, player, invite, clock, score posting, leaderboard rows |
| `native/style.ts` | Registers `assets/ui-style.json`, the theme, high-contrast and colour-vision tokens |
| `native/i18n.ts` | Locale from the runtime's interface language; `T()`, `N()`, `S()` |
| `native/classic.ts` | Loads the shared classic scripts (`loadClassic`) and types them |
| `src/rules.js` | Pure deterministic rules engine (`MeldRules` / CommonJS). No DOM, no timers |
| `src/content.js` | `MeldContent`: 5 themes, 40 journey stages, 6 lessons, 3 challenges, 5 achievements, daily seeds, offline validators |
| `src/session.js` | `MeldSession`: per-match driver, mode factories, undo stack, AI pacing (timers injectable: `setTimers`), settings/progress through `localStorage` |
| `src/store.js` | `MeldStore`: the progress document, its merge, the old cloud slot reader, session.js's checksummed envelope, the game's options and the old settings-KV keys |
| `assets/strings.json` | Translation tables the engine loads (English keys, nine locales); account lines are the engine's `starhermit.*` |
| `score-script.js` | StarHermit platform script (`server=`): range-checks a finished match total and posts it to the `high-score` leaderboard (canonical copy in the games repo's `tools/score-script.js`) |
| `assets/ui-style.json` | The UI style sheet, converted from `tools/ui-style.css` by `npm run css` |
| `assets/textures/` | Baked card faces and backs (atlases), felt, wood rim and floor per texture budget (`npm run textures`) |
| `assets/*.webp` | Authored images: hall key art, results still, card-back art (baked into `backs.webp`) |
| `sfx/` | 17 Opus clips, `manifest.txt` (canonical), `manifest.json` (generator input), `manifest.md` |
| `tests/` | `run.js` (rules/content/session, 52 tests), `store.test.mjs`, `i18n.test.mjs`, `native.mjs` (+ `native/*.play`) |
| `tools/` | `add-strings.mjs` (adds locale keys from a batch), `bake-joker.mjs` (the joker face, `assets/textures/joker.png`), `package-web.mjs`, `css.mjs` + `ui-style.css`, `bake-textures.mjs`, `gen-plays.mjs`, `browser-play.mjs` |
| `coverart.png`, `cover.jpg`, `icon.png` | Platform art |

---

## 2. Design pillars

**1. The table tells the truth.** Every fact that decides a turn — whose turn it is, deck
count, deadwood in hand, the exact contents of every table meld, each seat's score — is
readable as text in the HUD and rails at all times. *Rules in:* text and widget mirrors of
3D state (the hand strip, meld chips, scores), the objective sentence repeated in HUD and rail. *Rules out:* information that
exists only as a 3D affordance, hover-only tooltips, colour as a sole signal.

**2. One engine, one truth.** Hints, tutorials, the AI and the play-script generator
all call the same `legalActions` / `applyCommand` pair in `rules.js`. *Rules in:*
a hint is literally "the first legal action the engine would allow"; a future referee
script needs no second rulebook. *Rules out:* UI-side legality shortcuts, a separate
"tutorial mode" rules path, AI that peeks at hidden hands (it reads only `state`, and
`aiChoose` never touches opponents' cards).

**3. Deterministic and inspectable.** Every deal comes from a named seed through
`mulberry32`; every applied command appends `{tick, player, type, id, hash}` to the log and
`verifyReplay` can rebuild the match hash-for-hash. *Rules in:* daily challenges that are
identical for everyone, a Replay button that reports "identical final state", golden-seed
tests. *Rules out:* `Math.random()` anywhere inside resolution, hidden difficulty rubber-banding.

**4. Hall calm, not casino.** The fantasy is a lamplit municipal card room, not a felt-and-neon
table. *Rules in:* muted green/walnut/brass palettes, a slow four-chord pad, paper and wood
sound sources, one small particle burst reserved for a completed meld. *Rules out:* coin
showers, chip stacks, timers that shout, any sound above a conversational level.

**5. Nothing is a dead end.** Illegal input is always explained in words, not merely refused:
`reasonText` turns an engine reason code into an assertive screen-reader sentence while
`invalid` plays. *Rules in:* disabled action buttons that re-enable the instant the selection
becomes legal, Hint on demand, Undo in Practice. *Rules out:* silent rejection, modal
"you cannot do that" dialogs that steal focus.

---

## 3. Player experience

**Target player.** Someone who knows rummy from a kitchen table, or will learn it in two minutes.

**First 60 seconds.** The title screen names six doors: Play, Daily Challenge (badged with
today's UTC date), Journey (badged `unlocked/40`), Learn, How to Play, Settings. The two
teaching paths are one click away and neither is mandatory. Learn deals a real 2-player match
and states a single instruction in the objective bar — *"Drawing a card — Every turn begins
with a draw."* — and the lesson only completes when the player performs that action, which is
detected in `Session.prototype.checkLesson`. How to Play is four short cards (Draw / Meld /
Lay off / Discard & deadwood) plus the live keyboard map read from the current bindings.
A player who ignores both and presses Play still gets the whole rulebook implicitly: the
action tray disables everything illegal, so at the start of a turn only *Draw deck* and
*Take discard* are pressable, and after drawing, *Discard* lights up as soon as exactly one
card is selected.

**Session shape.** Choose mode (≤2 deliberate actions from title) → repeated turns of
draw / meld / lay off / discard, punctuated by 250–700 ms AI turns → results table with the
deadwood breakdown and the reason string → Next round (same match) or Play again / next
journey stage.

**The beat it is built around.** The turn where a card you drew for one purpose completes a
different meld, empties your hand, and the round ends on you rather than against you — the
score table then shows exactly whose leftover cards paid for it.

---

## 4. Core loop and rules contract

Owner of every rule below: `src/rules.js`.

### Cards and board

Cards are integers `0..51` (52 and 53 are the optional jokers); `rankOf(id) = id % 13` (0 = Ace … 12 = King), `suitOf(id) = (id/13)|0`
over the original suits `clover, diamond, heart, spire` (`♣ ♦ ♥ ♠`). Values (`cardValue`):
Ace = 1, 2–10 = pip value, J/Q/K = 10. State holds `deck`, `discardPile`, `hands[p].cards`,
`table[]` (`{cards, kind, owner}`), `scores[]`, `phase`, `turn`, `round`, `tick`, `log`.

### Deal (`initialState`)

`shuffledDeck(seed)` is a Fisher–Yates over `mulberry32(seed ^ 0x9e3779b9)`. Hand size is 10
for two players, 7 for three or four; cards are dealt one per player per round, hands sorted
by id, then one card is turned up as the discard pile. Two players therefore start with a
31-card stock.

### Turn structure

`phase` is `draw` then `act`. `legalActions(state, p)` returns `[]` for anyone who is not
`state.turn`, and:

- **draw** — `{type:'draw', source:'deck'}` while the stock is non-empty, `{source:'discard'}`
  while the pile is non-empty. Drawing moves the phase to `act`.
- **act** — every legal meld, layoff and discard, enumerated exhaustively:
  - **Sets** (`isSet`): 3 or 4 cards of one rank, all suits distinct. Both the 3-card subsets and
    the full 4 are offered when a rank appears four times.
  - **Runs** (`isRun`): 3+ consecutive ranks in one suit. Aces are low only — rank 0 never
    follows rank 12, because the check is strictly `rs[i] === rs[i-1] + 1`. Every sub-run of
    length ≥ 3 inside a maximal run is enumerated, so a 4-run offers both 3-card windows.
  - **Layoffs** (`canLayoff`): onto a set, a card of the same rank in a suit the set lacks, and
    only while the set has fewer than 4 cards; onto a run, a same-suit card exactly one rank
    below the low end or above the high end. Any player may extend any meld, including opponents'.
  - **Discards**: any card in hand.

A turn ends only on `discard`. Discarding rotates `turn` and resets `phase` to `draw`.

### Resolution order in `applyCommand`

1. Malformed command / missing `cmd.id` → rejected outright (state untouched).
2. `cmd.id === state.lastCommandId` → returns `{ok:true, duplicate:true}` with the same state:
   the idempotency guard the WebSocket path relies on.
3. Terminal phases accept only `nextRound`; otherwise off-turn commands are rejected.
4. The state is deep-copied; the command mutates the copy only. Any failure past this point
   increments `invalidActions[p]` and returns `{ok:false, reason}` — the caller keeps the old state.
5. On success: `tick += 1`, `lastCommandId` set, and `{tick, player, type, id, hash}` appended to `log`.

`hashState` is a djb2 over a canonical subset of the state and is the unit of replay verification.

### Round end and scoring (`endRound`)

A round ends the instant a hand reaches zero cards — after a meld, a layoff, or a discard —
with reason `player_out`; or, if a discard leaves the stock empty, with reason `deck_exhausted`,
in which case the winner is the seat with the lowest deadwood.

```
points = Σ deadwood(q) for every q ≠ winner
if reason === 'deck_exhausted'  points -= deadwood(winner)
points = max(points, 0)
scores[winner] += points
```

**Worked example.** Two seats, target 50. You (seat 0) discard your last card and go out;
seat 1 holds K♠ (10), 7♦ (7) and A♣ (1). `deadwood = [0, 18]`, reason `player_out`, so
`pointsAwarded = 18` and your total becomes `0 + 18 = 18`. Had the same hand ended by stock
exhaustion with you holding 4 points of your own, the award would have been `18 − 4 = 14`.

`roundBreakdown` records `{winner, reason, deadwood[], pointsAwarded, totals[], round}` — it is
exactly what the results table renders, so the score shown is never a re-derivation.

### Rule variants

`initialState(seed, opts)` takes `ruleset` (`classic` | `rummy500` | `gin`), `jokers` (0 or 2), `faceless` and
`oklahoma`, kept in `state.rules` (a state without it is classic) and carried through `nextRound`; the session's
`initial.options` records them, so replays and saved matches rebuild the same table. Practice is the only mode
that chooses them (its Rules, Jokers and Deck selects); every other mode is classic with the standard deck.

- **Jokers.** Ids 52 and 53, shuffled into the deck, worth 15 in a hand. A joker stands for any card in a set
  (3–4 cards) or a run (3–13 cards, ace low), and a meld keeps at least two natural cards. Laying a joker off
  uses the same test as any card (`canLayoff` asks whether meld + card is still a set or run). `allMelds(cards)`
  lists every meld a hand can form (jokers choose their stand-ins) and `bestPartition(cards)` the arrangement
  that leaves the least deadwood. A joker is the AI's last discard and always worth taking.
- **Faceless deck.** Jacks, queens and kings are left out (40 cards, runs ace to ten).
- **Rummy 500** (target 500, 2–4 seats). A meld or layoff adds the cards' values to the player's score at once; a
  round ends when a hand is empty or the deck runs out, and every card left in any hand is then subtracted from
  its owner (scores can fall below zero); `pointsAwarded` is the winner's net change. A player may take the
  discard pile from any depth: `draw` with `source: 'discard'` and `index` takes that card and all above it, and
  the card at `index` must be melded or laid off this turn (`mustUse`; `discard` answers `must_use_pickup`
  while it can still be used). A pickup whose card could not be used at once is `pickup_unusable`; the top card
  (no `index`) is free, as in the classic game.
- **Gin** (two seats, hand 10, target from Practice). Melds stay hidden: `meld` and `layoff` answer
  `no_meld_in_gin` / `no_layoff_in_gin`. After drawing, a player discards (`discard`) or knocks (`knock` with the
  card to discard) when the other 10 cards' best arrangement leaves at most `knockLimit` deadwood (10;
  Oklahoma gin: the first upcard's value, at most 10, set in `initialState`). A knock arranges and shows both
  hands; unless it is gin (no deadwood) the other seat lays its deadwood off onto the knocker's melds; then the
  deadwood is compared: the knocker scores the difference when lower (`knock`); gin scores the other deadwood
  plus 25 (`gin`); an equal or lower count for the other seat is an undercut and scores that seat the
  difference plus 25 (`undercut`). Two cards left in the stock end the hand with no points (`deck_exhausted`).
  The AI draws the discard when it lowers its best deadwood, discards what leaves the least and knocks at the limit.
- Joker gin and faceless gin are gin with the Jokers and Deck selects.

### Match end and tie-breaks

Reaching `targetScore` sets `phase = 'matchOver'`, `terminalReason = 'target_score_reached'`,
and `matchWinner` (highest score among those at or over the target). `comparePlayers` orders
equal scores by fewer `invalidActions`, then elapsed ticks, then stable seat order.

### RNG, undo and hints

Seeds: journey stages `hashStr('meld-hall-stage-' + n)`, dailies `hashStr('meld-hall-daily-' + YYYY-MM-DD)`
in UTC, lessons and challenges from their own string keys, practice from `Math.random()` unless a
seed is passed. `nextRound` reseeds deterministically as `(seed + round * 7919) >>> 0` and carries
scores, invalid counts and the log forward.

Undo exists only in Practice (`allowUndo = mode === 'practice'`); it rewinds through the stack of
serialized prior states until it reaches a state that is the human's draw phase, so one press
undoes a whole turn including the AI reply. The stack is capped at 200 entries.

Hint (`doHint` in `native/main.ts`) reads `session.legal()` and announces the first meld, else the first layoff,
else the first action — it never searches deeper than the engine's own enumeration, so it advises
without solving.

### AI

`aiChoose` is a pure heuristic over public state plus its own hand. On draw it takes the discard
when the top card shares a rank with two cards in hand, sits within two ranks of two same-suit
cards, or can be laid off immediately; otherwise it draws blind. On act it plays the largest
available meld, then any layoff, then discards the card maximizing `cardValue * 2 − links`, where
links counts rank matches (2) and near same-suit neighbours (1). Difficulty 1–3 changes only the
think delay (`max(250, 900 − 200·difficulty)` ms), not the policy. A third argument, `skill` (0–4,
default 4 = the policy above), is the league policy: when the policy would take the discard, a stable
hash of seed, tick and seat makes a lower skill pass it up `(4 − skill) × 22` % of the time and draw
blind instead (full strength wins about 95 % of matches against skill 0, 87 % against 1, 75 % against 2,
65 % against 3), so identical state still gives an identical choice.

---

## 5. Modes and progression

| Mode | Seats | Target | Seed | Undo | Ranked | Distinctive rule |
|---|---|---|---|---|---|---|
| Practice | 2–4 (chosen; gin 2) | 15/30/50/100, default 50 (Rummy 500: 500) | random | yes | no | The only mode with the setup panel: seats, target, AI difficulty 1–3, Rules (Classic, Rummy 500, Gin, Oklahoma Gin), Jokers, Deck |
| Journey | 2 → 3 → 4 by band | 40 + 15·band (+20 on mastery) | per-stage constant | no | no | 40 authored stages, auto-advance on a match win |
| Daily | 3 | 75 | UTC day | no | yes | Identical deal worldwide; the badge shows the day resolved from server time |
| Challenge | 2 or 4 | 40–60 | per-challenge constant | no | no | Three authored constraints (see below) |
| League | 2 | 50 | random | no | no | Five tiers (Bronze, Silver, Gold, Platinum, Diamond); tier *t* plays the AI at `skill` *t* |
| Learn | 2 | 15–30 | per-lesson constant | no | no | Completes on a required action, not on winning |

**Leagues.** League starts a two-seat match to 50 against the AI at the player's tier. Two match wins
(a tier's `wins`, reset by a loss) promote one tier; two match losses in a row (`losses`, reset by a
win) drop one, never below Bronze; Diamond cannot be left by winning. The standing is
`progress.league` `{ tier, wins, losses }` (merge keeps the higher tier, then the higher `wins`); the
mode screen shows it as "Silver League · 1/2 wins", and the results headline announces a promotion
or a drop. Reaching Diamond grants `diamond_league`. League matches save and resume like the others.

**Journey curve** (`makeStage`). Stage *n* (1-indexed): seats 2 for stages 1–10, 3 for 11–25,
4 for 26–40; AI difficulty rises at stages 13 and 25; every fifth stage is a *Mastery* stage with
+20 target, a 4-round cap instead of 6, and `minScore = targetScore`. Mechanic budget grows from
2 to all 6 of `draw, meld_set, meld_run, layoff, deadwood, pressure`, one added every four stages,
and the theme rotates through the five palettes by band. Tutorial flags fire at stages 1, 2, 3 and 5
(`draw`+`discard`, `meld_set`, `meld_run`, `layoff`). `journeyUnlocked` advances only on a match win.

**Lessons** are `lesson_draw`, `lesson_discard`, `lesson_set`, `lesson_run`, `lesson_layoff`,
`lesson_deadwood`; Learn always opens at the first one not marked in `settings.tutorialSeen`.

**Challenges** are `ch_speed` (win in ≤25 turns), `ch_frugal` (win a round holding ≤5 deadwood),
`ch_crowd` (four seats). Their goal text is shown in the objective bar and in the rail.

**Achievements** (idempotent, granted in `applyResultToProgress`): `first_out`, `meld_master`
(25 career melded cards), `streak_3`, `mastery_20`, `diamond_league`, `long_game` (100 rounds). Career counters,
unlocks and cleared stages persist under `meldhall.save.v1` with a djb2 checksum; a failed
checksum silently falls back to defaults rather than loading a tampered save.

---

## 6. Controls and interaction

Actions are declared in `starhermit.txt` (`control.*` with keys, `engine.gamepad.*` with pad
controls, grouped as Hand / Turn / Assists / Match); players rebind keys and pads in the runtime's
Options (Settings → Key bindings opens it), and How to Play lists the effective keys.

| Action (`control.`) | Keys | Gamepad | Pointer / touch |
|---|---|---|---|
| Previous / next card (`left`, `right`) | ← / → | D-pad or left stick left / right | — |
| Select card (`confirm`) | Enter, Space | South (A) | Click / tap a card in the hand strip, or a card of your hand on the table |
| Draw from deck (`draw_deck`) | D | West (X) | *Draw deck* in the tray, or the deck on the table |
| Take discard (`draw_discard`) | F | North (Y) | *Take discard*, or the discard pile on the table |
| Meld selection (`meld`) | M | Left shoulder | *Meld* (needs ≥ 3 selected forming a legal meld) |
| Lay off (`layoff`) | L | Left trigger | *Lay off* with one card selected; a meld chip in the Table rail; the meld's ring marker on the table |
| Discard (`discard`) | X | Right shoulder | *Discard* with one card selected |
| Undo (`undo`, Practice) | U | Select (View) | *Undo* |
| Hint (`hint`) | H | Right trigger | *Hint* |
| Camera reset (`camera_reset`) | C | Right stick press | — |
| Cancel (`cancel`) | Esc | East (B) | — (clears a selection, else opens the pause menu; closes dialogs, How to Play and the mode select) |
| Pause (`pause`) | P | Start (Menu) | ⏸ in the HUD |

The arrows always walk the hand (the focused card gets the focus ring); Enter and Space act on
whatever widget has focus (a card, a tray button) and select the card at the hand position when
nothing has focus. Every button also takes Tab and Enter. A table tap is a press and release within
12 px and 600 ms (a longer press or a drag is a gesture, not a tap), decided after the frame's UI is
built so presses on the HUD, rails, tray and hand stay theirs; the deck and the discard pile are
named targets in the accessibility tree (`Deck`, `Discard pile`).

**Input locking.** Legality *is* the lock: every tray button whose action is not currently legal is
disabled — all of them while an AI seat is thinking, because `legalActions` returns `[]` for a seat
not on turn. The AI waits while the pause menu or Settings is open, off the play screen, and while
the window is hidden (`refreshAI` in `native/main.ts`).

**Feedback per input.** Selection: the hand card lifts 10 px with an accent ring, the 3D card lifts
and bobs over an accent ring on the felt, the `select` sound. Legal action: the matching sound and a
rebuilt table; melds add a 32-particle burst. Illegal action: the `invalid` sound and an assertive
screen-reader sentence. Haptics (a 12 ms vibration) on every committed action when enabled and the
device has a motor.

---

## 7. Screens and UI flow

```
title ──Play──▶ mode ──Start──▶ play ──round/match end──▶ results ──Next round / Play again──▶ play
  │  └──Daily / Journey / Learn──────▶ play               results ──Leave──▶ title
  ├──How to Play──▶ help ──Back──▶ title
  └──Settings──▶ [Settings dialog]
play ──Esc/P/⏸──▶ [Pause dialog] ──Settings──▶ [Settings dialog] ──Done──▶ [Pause dialog]
                                 ──Help──▶ help ──Back──▶ play
```

Screens are drawn every frame by `native/screens.ts`; focus goes to each screen's first control
(Play, the Practice mode, Resume, Done, Next round). The pause menu and Settings are modal
`ui.dialog`s over a dim of the screen; Back/Escape closes the top one.

- **Title:** the key art under a dark scrim (a plain background in high contrast) with a slow warm
  lamp glow on detailed looks (static under reduced motion); Play (primary), Daily Challenge with the
  day, Journey with the stages unlocked (n/40), Learn, How to Play, Settings, Sign in with StarHermit
  (signed out) and Invite a friend (signed in), the profile line.
- **Mode select:** the six modes (the chosen one outlined) with its description, expected duration
  and ranking; Practice shows Players (2/3/4), Target score (15/30/50/100; 15 is a two-minute match) and AI difficulty selects,
  Challenge a challenge select, League its standing line; Back / Start. Practice's second row of selects
  is Rules, Jokers and Deck (see Rule variants). In gin the tray's Meld and Lay off give way to Knock; in Rummy 500
  a Take from {card} button appears while a deeper pile card could be used at once.
- **Play:** the HUD (objective, turn and deck badges, the score badge, ☰ progress, ⏸ pause, ⋯ status),
  the Objective / Progress rail and the Table (meld chips) / Scores rail, the action tray with key
  hints, and the hand strip of paper card buttons (52 × 72, rank over suit glyph, red suits in the
  palette's red). The hint line (5 s) and sound captions (1.8 s) show above the tray.
- **Hand History:** open from the title by touch, pointer, or keyboard. The 24 latest finished hands are listed by mode, round, winner, and points awarded. Open a hand to see each seat’s deadwood and match score, the match target, and how the round ended. The history lives in the existing progress save and merges by hand ID across devices. Above the list, Statistics shows per mode the hands finished, go-outs, points scored and average deadwood left in hand, and the career count of melds laid (`progress.stats`, merged by the larger count across devices).
- **Results:** the results still (hidden in high contrast and in short landscape), "Round N over" / "Match over", the
  headline, the score table (player, deadwood, match score / target, ★ for the round winner, the
  reason), unlocked achievements, the leaderboard line (signed in, finished matches), the Daily's
  top-ten board (signed in), Leave / Replay (verifies the replay envelope) / Next round or Play again.
- **How to Play:** four rule cards, the effective keys, pointer/touch and gamepad lines, Back.
- **Settings dialog:** a note that sound, graphics, language, larger text, high contrast and reduced
  motion are in the StarHermit Options; Open Options; Key bindings; Accessibility: Captions for sounds,
  Haptics, Left-handed controls (mirrors the action tray's order), Color palette; Done.

**Layouts** (by the window's logical size): **wide** (≥ 1024 px) keeps both rails beside the table;
**compact** puts the rails behind ☰ / ⋯ as sheets above the tray (scrolling past half the height);
**short landscape** (≤ 500 px tall, < 1024 px wide) packs the HUD into one band, stands the tray as a
two-column block on the right (key hints left out; they stay in Help) and runs the hand (44 × 60
cards) under the table. In every layout the table is framed in the band the HUD, the tray and the
hand leave (`setViewOffset`). Panels scroll inside when taller than the window; the runtime's
interface size scales everything on large screens; safe areas pad every edge. Nothing is cut off at
390 × 844, 844 × 390 or desktop sizes: the tray and hand wrap, the HUD badges wrap, the results table
sizes its columns to its headings.

---

## 8. Art direction

**Shell palette** (`style.css`): background `#0e1420`, panels `#1a2334` / `#223048`, text `#eef2f8`,
muted `#9aa8bc`, accent `#e8b34b` (brass), danger `#d86a6a`, ok `#6ad88a`, focus ring `#7fc4ff`.
Cards are cream `#f6f2e8` on a `#c8c0a8` border with `#22303e` ink and `#a83232` for the red suits.
High contrast swaps to pure black/white with `#ffd700` accent and `#00ffff` focus.

**Table themes** (`content.js`, one per journey band and per daily): Hall Dusk (felt `#2e5d4b`,
wood `#6b4a2f`, wall `#1b2436`, accent `#e8b34b`), Morning Gild, Midnight Parlor, Harvest Fair,
Winter Ledger. Each theme also drives key/fill light colours and the card-back tint.

**Shape language.** Round table (a 6.4-unit wood cylinder with a 6.0 felt inlay), rectangular
cards with a 0.7 × 1.0 footprint, ring markers for layoff targets, cone pendant lamps. Rows are
fixed by `FRAMING`: hand at z 3.4, melds at 0.4, opponents at −1.2 and back, stock and discard
at −2.6, camera at (0, 7.2, 6.4) with a 42° field of view looking at (0, 0, 0.6).

**Typography.** The UI uses the runtime's sans-serif face; the baked card faces use the bold serif
rank and suit glyph drawn at 256 × 368 px per card. The runtime's text-size and interface-size
options scale the UI.

**Motion.** Selected cards hover with a gentle bob; the meld burst is 32 particles with gravity; the
lamp light shimmers and dust drifts through it. The runtime's reduced-motion option stops the bob,
the shimmer, the drift, the burst and the title's lamp glow.

**Graphics.** ACES filmic tone mapping at exposure 1.15 with sRGB output; theme colours are sRGB.
A warm key directional light (the only shadow caster) with a hemisphere fill and a faint ambient
term; on detailed looks the pendant lamps' warm pool (a point light). Shadows and their map size, AO,
bloom, the grade and anti-aliasing are the level's own (`levelSettings()`, the engine's table every
StarHermit game reads; the table shows each tier's anchor level, and levels above an anchor raise
them). The art follows the level's tier (`native/quality.ts`; the old presets and budgets):

| | Low | Balanced | High | Ultra |
|---|---|---|---|---|
| Shadows (key light map) | off | 1024 | 2048 | 4096 |
| Ambient occlusion | off | off | on, ½ res (8 samples) | full res (16) |
| Bloom (lamp bulbs, selection glow, sparks) | off | on, ½ res | on, ½ res | on, full res |
| Colour grade + vignette | off | on | on | on |
| Anti-aliasing | none | FXAA | SMAA | MSAA ×4 |
| Reflections (`RoomEnvironment` + PMREM) | off | on | on | on |
| Hall | plain (flat materials, box cards) | detailed | detailed | detailed |
| Shading | Lambert | Standard | Physical (clear-coated card faces and backs) | Physical |
| Floor / felt / wood textures | — | 256 / 128 / 512 × 32 | 512 / 256 / 1024 × 64 | 1024 / 512 / 2048 × 128 |
| Rim / felt segments | 48 | 48 | 96 | 128 |
| Particles | sparks (≤ 12, ≤ 2× by level) | sparks (≤ 20, ≤ 2× by level) | sparks (≤ 64, ≤ 2× by level) + dust motes (140, ≤ 2× by level) | sparks (≤ 96, ≤ 2× by level) + motes (200, ≤ 400) |

The detailed hall adds the textured plank floor, wood-grain rim and felt fibre, the brass inlay ring,
wall panels, pendant lamps with glowing bulbs, exponential fog and rounded card slabs. Bloom runs on
the light before tone mapping in the runtime (three.js r137 bloomed after it), so its threshold is the
old 0.88 taken back through the curve (1.6). The runtime owns Auto (the device's graphics level),
render scale, the pixel-ratio cap, adaptive resolution, the frame-rate limit and readout; the old
per-effect overrides are not offered. A change of tier applies at once (materials and the hall are
rebuilt, the table kept).

**Textures.** The browser build painted its card faces, card backs (with the authored back art), felt,
wood rim and floor with per-pixel canvas grain at start-up; they are baked once with that same code
in Chrome (`tools/bake-textures.mjs`) into `assets/textures/` — one 13 × 4 face atlas and a back per
theme — and each card shows its face by its own top-face UVs into the atlas.

**Authored images.**

| Asset | Role |
|---|---|
| `assets/hall-keyart.webp` | Title backdrop under a 72–88 % dark scrim; suppressed in high contrast |
| `assets/results-still.webp` | Banner at the top of the results panel, decorative, hidden in high contrast |
| `assets/card-back.webp` | Composited at 85 % over the procedural card back, baked into `assets/textures/backs.webp` |

---

## 9. Audio direction

**Philosophy.** Everything is a wooden, papery or small-bell sound at conversational level; the
loudest event in the game is the match-win fanfare and it is still restrained. Sound never carries
information that is not also on screen — each cue has a caption string.

**Buses.** The runtime's buses and Options › Audio own the volumes, mute and the voice limit: the
effects play on *effects*, UI clicks on *interface*, the room tone and the chord pad on *music* (the
runtime has no ambience bus). Clips load one at a time once the mixer runs (natively at once, in a
browser after the first press); a clip still loading is silent (the browser build's synthesized
fallback blips are not ported: a live synthesis graph makes clip loads fail on the web runtime).

**Music and ambience.** Rendered offline once at start into looping clips: the four-chord triangle
pad (one chord every 3 s, each swelling in over 0.8 s and out by 3.2 s; a 12 s loop) and the hall's
room tone (noise through a 220 Hz low-pass, a 2 s loop). The pad's level rises with the melds on the
table (×1 to ×2 at six melds); its pitch no longer rises with it.

### SFX event table

Canonical copy: `sfx/manifest.txt`. Generator input: `sfx/manifest.json`.

| Event id | File(s) | Sound | Fires when |
|---|---|---|---|
| `select` | `card-select.opus`, `card-deselect.opus` | Card lifted off / set down on felt | A card enters or leaves the selection |
| `invalid` | `invalid-buzz.opus` | Dull wooden thunk with a muted buzz | Any rejected command |
| `draw` | `card-draw.opus`, `card-draw-take.opus` | Card off the stock / plucked from a pile | Either draw source, human or AI |
| `meld` | `meld-fan.opus` | Three cards fanned onto wood | A set or run is accepted; fires with the particle burst |
| `layoff` | `layoff-tap.opus` | Card tapped and slid beside others | A card extends an existing meld |
| `discard` | `card-discard.opus` | Card tossed onto a pile | End-of-turn discard |
| `turn` | `turn-chime.opus` | Small bell on a wooden mallet | Turn returns to the human seat |
| `deal` | `deal-round.opus` | A row of cards dealt onto felt | A match starts, and on *Next round* |
| `hint` | `hint-shimmer.opus` | Two rising glass bell tones | Hint button or **H** |
| `roundWin` | `round-win.opus` | Brass bell cascade with a harp gliss | Results: the human took the round, match continues |
| `roundLose` | `round-lose.opus` | Three descending marimba notes | Results: an opponent took the round or the match |
| `matchWin` | `match-win.opus` | Restrained brass-and-harp fanfare | Results: the human reaches the target score |
| `achievement` | `achievement-chime.opus` | Glockenspiel with a ringing tail | Each achievement unlocked; lesson completion |
| `ui` | `ui-click.opus`, `ui-confirm.opus` | Wooden click / tick | Mode and option picks |

**Captions.** With *Captions for sounds* on (default), every event above except `ui` shows its
caption for 1.8 s above the tray in play, at the bottom edge elsewhere.

---

## 10. Localization

**Languages:** en-US, en-GB, es-419, es-ES, de-DE, fr-FR, fr-CA, pt-BR, it-IT — every player-facing
string (title, mode select, HUD, rails, tray, hand and meld labels, hints, rejection reasons, results,
help, pause, settings, lessons, challenges, achievements, sync status, captions, account lines) ships
in all nine. Card names use rank letters and suit glyphs and need no translation.

**Where strings live:** `assets/strings.json` holds the tables keyed by the English source text (en-GB,
es-ES and fr-CA list only their differences — *Colour palette*, *Ajustes*, *pointage*); the engine's
`strings` is the lookup and its `starhermit.*` keys the account strings. `native/i18n.ts` picks the locale from the
runtime's interface language (`preferences().language`: Options › Language, else the account's
preferred language, else the device's; es-MX → es-419, en-AU → en-GB, fr → fr-FR, pt-PT → pt-BR) and
follows a change at once: every string is drawn through `T()` each frame. "Meld Hall" and
"StarHermit" stay untranslated. The browser build's own Language setting (`sh-language.js`, its
`ui.language` account key) is replaced by the runtime's Options; the old key is removed.

**Expansion:** panels cap at 680 px and wrap, the tray and HUD badges wrap, so a 30–40 % expansion in
German or French costs height, never clipping.

---

## 11. Accessibility

- **Keyboard and gamepad.** Title → mode → play → results → title is operable by Tab / arrows /
  Enter or the pad's D-pad and South; in play the action keys and pad controls of section 6. Focus
  moves to each screen's first control on entry.
- **Focus visibility.** A 3 px `#7fc4ff` ring (2 px offset) on every focusable widget, `#00ffff` in
  high contrast.
- **Screen readers.** Every widget is in the runtime's accessibility tree with its role and name: the
  hand's cards are toggles named "Q♥, value 10" (pressed when selected), the meld chips name their
  cards, the deck and discard pile on the table are named targets. Turn changes, hints, lesson
  completion, results headlines and replay checks are announced politely; rejections assertively.
- **Colour.** Suits carry glyphs as well as colour. Three colour-vision palettes (the game's own
  option) shift the accent and the red-suit ink (`#14568f` for deuteranopia/protanopia, `#b03a2e` for
  tritanopia).
- **Captions** are on by default for all non-UI sounds; **haptics** can be turned off.
- **The runtime's options:** reduced motion (section 8), larger text and interface size, high
  contrast (the old black/white palette with a gold accent; decorative images hidden).
- **Targets.** Buttons are at least 44 × 44 px, the hand cards 52 × 72 (44 × 60 in short landscape).

---

## 12. StarHermit integration

`starhermit.txt` declares `name=Meld Hall`, `owner`, `server=score-script.js`, `cover=cover.jpg`,
`launch=index.html` (the engine's web loader), the `engine.*` lines and the controls.

- *Player.* `player()` from `starhermit:platform`: the profile line reads "Playing as \<display
  name\> — progress \<syncing… / saving… / synced to your account / offline — saved on this device\>";
  signed out, "Guest profile — progress is saved on this device." and a **Sign in with StarHermit**
  button (`requestSignIn`). A session that ends toasts "signed out" and play goes on locally.
- *Save.* The progress document (journey unlock and clears, mastery count, dailies, achievements,
  career counters) is the engine save (`saves`, on the device and in the account's cloud slot), the
  same plain JSON the browser build mirrored to `game:<slug>`. `session.js` reads and writes it
  through a `localStorage` stand-in (`native/platform.ts`) with its checksummed envelope. A save from
  another device merges in (`saves.onStatus`, `saves.onConflict` → `src/store.js mergeProgress`: the
  further unlock, the union of clears, dailies and achievements, the larger counters). The browser
  build's slot shows as foreign: it is merged with this device's progress and replaced once
  (`saves.foreign()` + `replaceForeign`). Guests' old browser `localStorage` progress cannot migrate.
- *Settings.* The game's own options (captions, haptics, colour palette, left-handed tray, lessons
  seen) are engine `settings` under the same keys; the browser build's values in the account's
  settings KV are adopted (unless set here since), then every key it wrote there is removed (volumes,
  mute, graphics, motion, contrast, text size, bindings, `ui.language` — now the runtime's Options).
  Key bindings are the runtime's (renamed actions: `draw_deck`, `draw_discard`, `camera_reset`; old
  custom bindings of the camelCase actions do not carry over).
- *Clock.* The Daily's UTC day comes from the platform's clock (`serverNow()`), else the device's.
- *Invite link.* Signed in, **Invite a friend** copies the platform invite link (clipboard capability)
  with a toast.
- *Leaderboard posting.* Signed in, every finished match except lessons posts the player's match
  total once through `score-script.js` (a practice session whose socket carries `{ type: 'result',
  scores: { 'high-score': total } }`; the script range-checks it, 0–1000, and posts it to the "Match
  score" board) and the results show "Leaderboard rank: #N" (or posted / not posted). Rounds post
  nothing; guests post nothing and see no line. Solo scores keep the score script's range check
  (no server replay); there is no multiplayer to referee.
- *Daily board.* Signed in, the Daily's results list the board's top ten (display names); personal
  bests stay in the save.

**Not used:** rooms, matchmaking, chat, presence, platform achievements (achievements and career
stats stay in the save), telemetry (the browser build's local funnel is not ported). The old local
dev server (`server.js`, with an unreachable hosted-table `/ws` backend) is gone.

---

## 13. Technical architecture

**Module graph.** `rules.js` and `content.js` depend on nothing; `session.js` on both; `store.js` on
nothing; the string tables on nothing. `native/classic.ts` loads them as classic scripts
(`loadClassic`), so `tests/run.js` runs the very code the client runs, in plain Node. `native/main.ts`
owns the app state and wires `screens.ts` (UI), `render.ts` (table), `audio.ts`, `platform.ts`.

**Time.** The runtime's fixed steps (60/s) drive a clock the AI's think time runs on (`session.js`
`setTimers`, 900 − 200 × difficulty ms, at least 250); a paused game, a hidden window and slow frames
never move the table, and play scripts replay exactly. Widget presses run after the frame's UI is
built (`later`); table taps are decided then too.

**Determinism and replay.** All hidden information derives from one 32-bit seed. `buildReplay`
emits `{schema, rulesVersion, seed, options, commands, hashes, terminal}`; `verifyReplay` re-runs the
commands and compares hashes, so a tampered hash is detected at its index. The results' *Replay*
button runs it and shows the outcome.

**Performance.** The table's cards are rebuilt on every state change (≤ ~60 meshes) from geometry
cached per card face and one face material; particles are one preallocated `Points` buffer per tier.
Static textures are baked images; the audio loops render offline at start.

---

## 14. Testing and acceptance criteria

`npm test` runs:

- `tests/run.js` (52 tests): meld validity, card values, sub-run enumeration, deal shape and
  per-seed determinism; rejection paths and no mutation on failure; going out, scoring, match end,
  `nextRound`, serialization; golden matches across seeds and seats; replay determinism and
  tamper detection; 2000 malformed commands; content validation (40 stages, mastery every fifth,
  dailies, themes, achievements, lessons); session undo / lesson / progression; the injected AI timers.
- `tests/store.test.mjs`: the old cloud slot migrates, two devices merge without losing either side,
  session.js's envelope round-trips through the stand-in, options are validated and every old
  settings-KV key is removed.
- `tests/i18n.test.mjs`: every key `native/*.ts`, the content and the captions use is translated in
  every locale with placeholders intact and no stale rows; the account lines; locale switching.
- `tests/native.mjs`: the web index is current, `tsc` passes, `starhermit check .` has no warnings,
  and the `tests/native/*.play` scripts (generated by `tools/gen-plays.mjs`, the seated player played
  by the rules' AI) drive the real UI offscreen (`--render-check`):
  - `menus.play` (desktop): How to Play, Settings (left-handed tray), the mode select with a Practice
    target, a Practice turn (draw, undo, hint, a keyboard pick), pause, Help from pause, Settings from
    pause, leaving; Learn's first lesson;
  - `journey-1.play` (desktop): Journey stage 1's first round to its results with the first draw by a
    click on the deck on the table, Next round, pause, leave;
  - `full-hall-phone.play` (390 × 844 @3): the Full Hall challenge via the mode select, both sheets,
    the whole four-player match to "Opponent 4 wins the match.";
  - `low-deadwood-landscape.play` (844 × 390 @3): the Low Deadwood challenge to the match's end, Replay
    verified, leave.

`npm run test:browser` (`tools/browser-play.mjs`) plays Journey stage 1's first round into round 2 in
GPU Chrome on the packaged loader at desktop (mouse, D key, a click on the 3D deck), phone (DPR 3)
and phone landscape (DPR 3) by finger taps (CDP touch, including a tap on the 3D deck), failing on any
console error or warning or the runtime's error screen. `npm run package` regenerates the loader and
index after every change.

---

## 15. Asset inventory

| Path | Purpose | Source | Status |
|---|---|---|---|
| `assets/hall-keyart.webp` | Title screen backdrop | FLUX.2 klein, seed 70831, 1344×768 → WebP q80 (25 KB) | generated in this pass, wired |
| `assets/results-still.webp` | Results panel banner | FLUX.2 klein, seed 25514, 1024×576 → WebP q80 (45 KB) | generated in this pass, wired |
| `assets/card-back.webp` | Card back art over the procedural back | FLUX.2 klein, seed 41207, 512×512 → WebP q85 (139 KB) | generated in this pass, wired |
| `coverart.png` | Platform cover, 1200×675 | prior pass | shipped |
| `icon.png` | Platform icon | prior pass | shipped |
| `assets/textures/*` | Card face atlas, card backs per theme, felt, wood rim, floor | the browser build's procedural painters, baked by `tools/bake-textures.mjs` | shipped |
| Table, lamps, hall geometry | In-scene geometry | parametric (`native/render.ts`) | shipped |
| `sfx/card-select.opus`, `card-deselect.opus` | `select` | MOSS-SFX v2.0 | shipped |
| `sfx/invalid-buzz.opus` | `invalid` | MOSS-SFX v2.0 | shipped |
| `sfx/card-draw.opus`, `card-draw-take.opus` | `draw` | MOSS-SFX v2.0 | shipped |
| `sfx/meld-fan.opus` | `meld` | MOSS-SFX v2.0 | shipped |
| `sfx/layoff-tap.opus` | `layoff` | MOSS-SFX v2.0 | shipped |
| `sfx/card-discard.opus` | `discard` | MOSS-SFX v2.0 | shipped |
| `sfx/turn-chime.opus` | `turn` | MOSS-SFX v2.0 | shipped |
| `sfx/deal-round.opus` | `deal` | MOSS-SFX v2.0, 100 steps | generated in this pass, wired |
| `sfx/hint-shimmer.opus` | `hint` | MOSS-SFX v2.0, 100 steps | generated in this pass, wired |
| `sfx/match-win.opus` | `matchWin` | MOSS-SFX v2.0, 100 steps | generated in this pass, wired |
| `sfx/round-win.opus`, `round-lose.opus` | `roundWin`, `roundLose` | MOSS-SFX v2.0 | shipped |
| `sfx/achievement-chime.opus` | `achievement` | MOSS-SFX v2.0 | shipped |
| `sfx/ui-click.opus`, `ui-confirm.opus` | `ui` | MOSS-SFX v2.0 | shipped |
| Music and ambience | Chord pad and room tone | rendered into clips at start-up (`native/audio.ts`) | shipped, by design |

No 3D model assets: every prop in the hall is parametric geometry, so a mesh import would add
weight without changing the silhouette.

---

## 16. Known limitations

- **Challenge constraints are advisory.** `ch_speed`'s 25-turn limit and `ch_frugal`'s 5-deadwood
  cap are stated in the objective text but not enforced or verified by the rules engine; only
  `ch_crowd`'s seat count actually changes play.
- **Journey stage goals are partly decorative.** `goals.maxRounds`, `parTurns` and `minScore` are
  authored and validated offline, but nothing fails a stage for exceeding them; a stage clears on a
  match win alone.
- **Aces are low only.** K-A-2 is never a run. This is deliberate but is not stated anywhere in the
  in-game help.
- **`comparePlayers` elapsed-time tie-break is nominal.** Ticks are shared across seats, so the
  comparison falls through to stable seat order.
- **Match in progress.** Every move (and leaving the match) saves it as `progress.savedMatch` (the seat state, replay commands and the mode's content; `Session.snapshot`, `restoreSession`); a finished match or round clears it, lessons never save. The title offers Resume match while one exists; it rebuilds the session and the AI carries on. A save from another device merges in only when this device has none and it is under a day old. Settings, career stats, unlocks and completed hands persist.
- **Undo can rewind past a round boundary's intent.** It rewinds to the last human draw phase, which
  after a `nextRound` is the first turn of the new round rather than the end of the previous one.
- **Port differences (StarHermit engine).** The synthesized fallback blips that played while a sample
  decoded are gone (a clip still loading is silent); the chord pad's pitch no longer rises with the
  table; the Graphics panel's per-effect overrides, render-scale slider and FPS readout are the
  runtime's Options (quality tier, scale, frame limit); the game's Language, volume, reduced-motion,
  contrast and text-size settings are the runtime's; custom key bindings from the browser build do not
  carry over (actions renamed to lowercase); guests' browser `localStorage` progress does not migrate
  (signed-in cloud saves do). Changes made on purpose: the table takes each match's theme (the browser
  build kept the theme of the first match played in a page), the hint text also shows above the tray
  for 5 s (it was screen-reader only), and the Left-handed option mirrors the action tray (it was
  stored but changed nothing).
- **Hosted client path.** There is none: Meld Hall is solo against AI seats; the old dev server's
  hosted-table backend was never reachable from the client and is removed.

## Design intent not yet implemented

1. **Enforced challenge goals.** Turn and deadwood constraints evaluated in the session driver so a
   challenge can be failed, with the failure reason shown on the results screen.
2. **Online tables.** Two-player tables over platform-routed realtime rooms (matchmaking/friend
   invites) with a server-script referee. A separate ranked daily board.

<!-- regional-localization:start -->

### Regional interface languages

The string tables include complete regional variants for `fr-BE`, `de-BE`, `en-SG`, `en-HK`, `en-BQ`, `es-CO`, `de-IT`, `fr-IT`, `es-CL`, `es-AR`, `es-EC`, `de-BR`. These reuse the corresponding existing translations in their language family. The runtime can resolve the exact regional tag. Language selection is available from the game’s Options panel or F2 and is saved per player in `ui.language`. Changes apply during play. Additional national, regional and indigenous language packs are only shipped once every English message has a translation with intact placeholders and markup. Complete additional language tables: `ja-JP`, `nl-BE`, `zh-SG`, `ms-SG`, `ta-SG`, `zh-HK`, `yue-HK`, `nl-NL`, `fi-FI`, `sv-FI`, `et-EE`, `id-ID`, `vi-VN`, `da-DE`, `lb-BE`, `co-FR`, `eu-FR`, `ca-FR`, `oc-FR`, `sl-IT`, `ca-IT`, `oc-IT`, `ca-ES`, `eu-ES`, `gl-ES`, `su-ID`, `bew-ID`, `km-VN`, `ru-FI`, `ru-EE`, `fur-IT`.

<!-- regional-localization:end -->

## Engine 1.55.0

Browser play uses the StarHermit 1.55.0 web runtime on WebGPU, or WebGL 2 where WebGPU is missing. Automatic ray-traced shadows are enabled on supported Vulkan devices, with mapped-shadow fallbacks elsewhere. Packaging creates block-compressed runtime textures and compressed glTF copies, retaining original image fallbacks.

The help screen replays through retained native UI while its contents, options, layout and key bindings are unchanged.

Toasts use native engine stacking, styling, accessibility and lifetime management.

Browser rendering uses the engine's asynchronous pipeline creation so newly encountered materials do not stall the page. Native play retains the engine's synchronous pipeline behavior.

Higher graphics tiers use native per-object motion blur for moving pieces and effects. Camera motion stays sharp, lower tiers omit the effect, and the runtime's Motion blur and Reduce motion preferences remain authoritative.

On engine 1.53.0 and later, browser play through WebGL 2 compiles a frame's shader programs together and holds that frame until they are linked, blends skinned meshes in one pass, reuses the window pass's depth, and uses a hardware WebGL 2 context when WebGPU's adapter is software.

On engine 1.55.0 (host API minor 55), slow devices get the engine's resolution and quality budget at the lowest graphics levels.

## Engine 1.57.0

Graphics Options offer Auto and Custom. The table requests visual effects from the runtime’s current graphics level, with the player’s Custom choices applied by the runtime. Auto uses the new dynamic-resolution behavior for untimed frames on phones and other devices without GPU timings. Performance data sharing is controlled in Options › Online.

## Engine 1.72.0

Targets engine 1.72.0 (host API minor 71). The indoor hall table keeps its single key light, tuned bloom and sharp card focus without adopting the sky, rain, lens-flare, bokeh or cascaded-shadow additions of 1.58, and fits within the default limits. It sets `renderer.antialias` from the graphics settings, so vendor upscalers (on by default from 1.71) do not override the chosen anti-aliasing.
