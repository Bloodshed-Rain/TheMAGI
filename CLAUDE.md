# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

MAGI (Melee Analysis through Generative Intelligence) is an Electron + React desktop app that analyzes Super Smash Bros. Melee replays (.slp files via slippi-js) and generates AI coaching feedback via LLM providers.

## Commands

- **Install**: `npm ci` then `npx electron-rebuild` (rebuilds `better-sqlite3` and `koffi` against the Electron ABI — required before `npm run dev` will boot). Newer npm blocks package install scripts unless approved; `package.json` `allowScripts` pre-approves the five native/binary packages. If `npm install-scripts ls` still lists blocked packages, the Electron binary is missing and `electron`-importing tests fail.
- **Dev mode**: `npm run dev` — runs `scripts/dev.js`: compiles main/preload via `tsc -p tsconfig.main.json`, starts the Vite renderer server, then spawns Electron with `VITE_DEV_SERVER_URL` set. Also auto-loads `key.env` into `process.env`.
- **Build**: `npm run build` — compiles main process TS, builds renderer via Vite, packages with electron-builder
- **Platform builds**: `npm run build:linux`, `build:win`, `build:mac`
- **Run pipeline CLI**: `npx tsx src/pipeline-cli.ts <file.slp> [--target player] [--json]`
- **Run import CLI**: `npx tsx src/import-cli.ts <folder> [--target player]` (bulk-imports a folder into the local DB)
- **Backfill per-instance events**: `npm run backfill [-- --force] [-- --limit N]` (`scripts/backfill.js` sets `ELECTRON_RUN_AS_NODE=1` and runs `src/backfill-cli.ts` under Electron's Node; works from cmd.exe, PowerShell and POSIX shells) — re-parses already-imported replays to fill the v10-v14 event tables and (since v1.11.0) rewrite `game_stats`, `character_signature_stats` and `highlights` from the same parse. A plain run picks games whose `games.events_version` is NULL or below `FRAME_EVENTS_VERSION` (`src/pipeline/frameEvents.ts`); `--force` re-parses all. Must run through Electron's node when better-sqlite3 is electron-rebuilt (plain `npx tsx` hits a NODE_MODULE_VERSION error); the CLI prints this hint on failure. The raw `npx electron --require tsx/cjs …` form only works when the env var is already set in that shell. Idempotent per game (delete + reinsert in one transaction); re-hashes files so moved/replaced replays are skipped, never misattributed.
- **Type-check**: `npm run typecheck` (main via `tsconfig.main.json` + renderer via `tsconfig.renderer.json`, both `--noEmit`). `npm run build:renderer` builds only the Vite bundle.
- **Pre-PR / CI gate** (`.github/workflows/build.yml`, Node 22): `npm run typecheck`, `verify:docs`, `verify:release`, `npm test`, `npm run lint`, `npm run format:check`. `verify:docs` checks relative links/anchors in README, CHANGELOG, CONTRIBUTING and `docs/*.md`; `verify:release` checks version agreement across package/README/changelog. Lint and format only cover `src/`.
- **Run tests**: `npm test` — runs Vitest once over `tests/**/*.test.ts`
- **Single test file**: `npx vitest run tests/pipeline.test.ts` (or pass a name pattern: `npx vitest run -t "neutral win rate"`)
- **Watch tests**: `npm run test:watch`
- **Lint / format**: `npm run lint` (ESLint), `npm run lint:fix`, `npm run format` (Prettier write), `npm run format:check`

## Architecture

### Process Model (Electron)

Three processes communicate via IPC:

- **Entry** (`src/main/entry.js`): Tiny CommonJS shim that Electron actually launches (per `package.json` `"main"`). In dev (`VITE_DEV_SERVER_URL` set) it requires `tsx/cjs` and loads `index.ts` for live TS; in production it loads the precompiled `dist/main/main/index.js`. **Do not move or rename this file** — it's the dev/prod fork point.
- **Main** (`src/main/index.ts`): Electron main process. IPC channels are registered through `src/main/ipc.ts`, with handlers split across `src/main/handlers/` (analysis, stats, llm, config, import, watcher, dolphin, dialog, stockTimeline, embeddedReplay, obs). Shared state in `src/main/state.ts`.
- **Native** (`src/main/native/win32Embed.ts`): Windows-only FFI via `koffi` to user32/dwmapi for embedding Dolphin's window into a BrowserView region (used by `embeddedReplay` handler). Guard all calls with `process.platform === "win32"` — there is no macOS/Linux equivalent.
- **Preload** (`src/preload/index.ts`): Bridges main↔renderer via `contextBridge`. Exposes `window.clippi` with typed IPC invoke wrappers. The renderer accesses **only** what's exposed here — adding a new IPC channel requires touching the handler, `ipc.ts`, the preload bridge, and `src/renderer/global.d.ts` together.
- **Renderer** (`src/renderer/`): React 19 SPA built with Vite. Pages in `src/renderer/pages/`, components in `src/renderer/components/`. Uses `react-router-dom` v7 for routing, Zustand stores in `src/renderer/stores/` (`useGlobalStore`, `useReplayPlayerStore`) for cross-page state, and `@tanstack/react-query` for IPC-backed async data.

### Data Pipeline

`src/pipeline/` is the core analysis engine (barrel-exported via `index.ts`):
- `types.ts`: All interfaces (`GameSummary`, `PlayerSummary`, `DerivedInsights`, signature stats)
- `helpers.ts`: Shared utilities (frame conversion, action state classifiers, stage bounds derived from `STAGE_LEDGE_X`, move ID mapping). The move table mirrors slippi-js (`52 pummel, 53 fthrow, 54 bthrow, 55 uthrow, 56 dthrow`; grabs never appear as moves) and `tests/moveIds.test.ts` checks parity with the library.
- `killEvidence.ts`: What a kill conversion establishes — victim position at the FINAL HIT (never at `endFrame`, which is already the blast zone for every side/bottom death), death direction from the stock-loss action state, and the spike / offstage-kill predicates every highlight, signature stat and live alert must use.
- `recoveryStats.ts`: PlayerSummary recovery/edgeguard counters; an edgeguard kill needs a hit during the recovery or a ledge occupation, and death/respawn frames never open a situation.
- `frameEvents.ts`: Per-instance event extraction (shared detector pass) — conversion/stock records, situational habit choices (knockdown/ledge/OOS with percent/corner/pressure conditions + punished flags), attack instances with measured endlag, neutral segments. Single source of truth for situation detection; `derivedInsights` habit profiles aggregate from here. Events are persisted per-game into the `conversions`/`stock_deaths`/`habit_instances` tables (schema v10).
- **Event definitions are versioned.** Changing what a persisted event row means (a detector fix) requires bumping `FRAME_EVENTS_VERSION`; `persistFrameEvents` stamps `games.events_version`, a plain backfill re-parses stale games, and `getPatternData` only aggregates version-sensitive fields (death verdicts, habit `punished`) from current games. Habit `punished` = hit/grabbed from the option's start until 20f after it ends (min 45f) — NOT "a new conversion started" (slippi-js conversions continue through tech chases/ledge traps). A stock is lost iff `endFrame != null` (`stockWasLost`); `deathAnimation` 0 is DeadDown, not a sentinel.
- `measuredDI.ts`: Stick-input DI measurement (no proxy) — per-death verdicts (NO_DI/WRONG_DI/OK_DI/GOOD_DI/FAILED_RECOVERY/SD). The final-hit search is anchored at dying-state entry (Star KOs decrement the stock 100+ frames later); no hit in the final window + a live kill conversion = FAILED_RECOVERY, no conversion = SD. Scored against the observed launch perpendicular, resource-fault flags (died offstage with double jump unspent), and victim-side throw-DI records (sector normalized by thrower facing). Merged into `frameEvents` stock records + `throwDI`; persisted via schema v11 (`stock_deaths` DI columns + `throw_di` table); surfaced in death keyMoments and a "Measured DI" prompt section.
- `recoveryEvents.ts`: Recovery spans + edgeguard commitment (schema v12 `recovery_spans`) — per-span route (high/mid/low), DJ-burn timing, up-B delay, landing outcome, crossed with the edgeguarder's deepest commitment (onstage/ledge/shallow/deep), invincible ledge-holds, and contested/hit flags. Both players' spans recorded (opponent spans = your edgeguard opportunities). Depth×kill numbers are descriptive, not causal — always surface sample counts. Cliff states never open a span (ledge hangs are the habit ledger's domain). Legacy recovery/edgeguard counters in `playerSummary.ts` remain until a refactor; new consumers read spans.
- `shieldEvents.ts`: Shield frame-gap audit (schema v13 `shield_blocks`) — per blocked hit: measured frame gap (attacker's endlag end from the attack-instance tagger vs defender's shieldstun exit), grab-range gate, OOS choice, and a grade (punish-taken/punish-missed/unsafe-challenge/correct-hold/neutral; mid-string blocks = "pressured"). A defender's rows double as the attacker's pressure-quality data. When an attack instance's endlag never resolved (attacker rolled into another commitment — Falco pillar shine, Peach float), attacker-actionable falls back to the next commitment start via `resolveCommitmentEnd`. Guaranteed-punish grading requires gap ≥ 8 AND in-range AND attacker grounded (keeps laser/retreat blocks from false "missed guaranteed" claims).
- `gameEvidence.ts`: Per-moment lines for the game/set coaching prompt, built only from `frameEvents` records (no new detectors): every opening in order with its first hit, opening type and hits; first-hit counts; punished options with timestamp and cost (`HabitInstance.punishDamage` / `punishTookStock`, from `frameEvents.habitPunishCost`: percent from the start of the situation to the end of the opponent's punish); unpunished blocks and misses; failed recoveries; item hits. `hitLabel` names an item hit by the item that dealt it (`frameEvents.itemHits`, from `collectItemHits` in `src/peachItems.ts`) and never guesses one. `itemHits` and the habit cost fields are computed per game and not persisted.
- `whiffEvents.ts`: Whiff-punish ledger (schema v14 `whiff_events`) — the opportunity denominator: every unconnected attack instance outside conversion windows and onstage, with min distance / observer actionability / punishable-frames gates deciding `opportunity`, plus `punished` and reaction delay. Opponent whiffs = your capture rate; own whiffs = exposure. Combo-filler whiffs (inside conversion windows) and offstage recovery specials are excluded by design.
- `frameData.ts`: Static frame data (jumpsquat, grab startup) + wrappers for slippi-js's `framedata.getAerialFrameData` (real landing lag/autocancel windows, keyed by INTERNAL character id) and `animations.getDeathDirection` — both verified to exist; use them instead of hand-authoring tables.
- `processGame.ts`: Main orchestrator — parses .slp via `SlippiGame`, returns `GameResult`
- `playerSummary.ts`: Builds per-player stats (neutral, conversions, movement, recovery, edgeguards)
- `signatureStats.ts`: Character-specific stat detection (26 characters). Hit-sequence stats read conversion move lists; frame-based stats document their action-state ids (Peach float aerials 344-348 → Landing 42; tech-chase grabs = capture within 20f of a down/tech state); laser counts come from item spawns (Falco 55, Fox 54); every other special-move `*Count` is connected hits. Definitions and evidence live in `docs/melee-accuracy.md`.
- `derivedInsights.ts`: Habit profiles, key moments, performance by stock
- `adaptation.ts`: Cross-game adaptation signals for multi-game sets
- `highlights.ts`: Detects notable moments (zero-to-deaths, spike kills via `killEvidence`, high-damage, 4-stocks, JV5/JV4, comebacks = won after a 2-stock deficit, character sequences). Never label a technique the data cannot establish (no "tipper", no "Ganoncide").
- `characterData.ts`: Character metadata
- `patterns.ts`: `PatternData` — one shape for measured habits/DI/whiffs/shield/recovery, filled from one game (`patternsFromFrameEvents`), merged for sets, or from DB history (`db.ts getPatternData`); `formatRecurringPatterns` prints this game · matchup history · character history side by side with ◄ deviation flags and sample guards (`EVENT_SAMPLE_GUARDS`).
- `prompt.ts`: **Every analysis is scoped to the data that invoked it.** `SYSTEM_PROMPT` (game/set — insight-first and scoped to THIS game/set: findings must have happened in the reviewed game with n-of-d evidence, cost, and replacement; history only decides whether to call one a habit; headings The Read / Fix This First / Also Worth Fixing / Exploit Next Game / Keep Doing / Set Analysis / Practice Plan, which `renderer/utils/parseCoachingSections.ts` classifies), `SYSTEM_PROMPT_AGGREGATE` (character/stage/opponent — the player's games AS that character, on that stage, or vs that opponent; no lifetime profile), `SYSTEM_PROMPT_CAREER` + `assembleCareerPrompt(CareerPromptData)` (ALL recorded games — the Dashboard analysis: cross-character/cross-matchup persistence, early-vs-recent drift, win/loss separators; handler `analyze:career`, contract in `src/careerAnalysis.ts`, heading "Only the Full Record Shows"; it opens with "What Wins You Games" (one `- **Title:** sentence` bullet per strength) and "How Far You've Come", which the Dashboard's lead card reads back with `renderer/utils/careerLead.ts` — change that bullet shape in both places. Early-vs-recent figures come from `careerAnalysis.buildCareerDrift`: ratios of each window's totals, never averages of per-game rates (a game with an empty denominator stores 0); the card's "then → now" tiles are `selectCareerProgress` over the same rows), `assembleUserPrompt(results, tag, background?, patterns?)`, `assembleAggregatePrompt(stats, scope, id, { lifetimeGames })`, `assemblePlayerContext` (opponent dossier only). Bump `COACHING_PROMPT_VERSION` when these prompts or their inputs change — `coaching_analyses.prompt_version` gates cache reuse. Game/set entry points get the matchup record and recurring patterns via `src/coachingContext.ts` (`buildCoachingContext`), excluding the analyzed game ids from their own history.

### Supporting Modules

- `src/meleeAccuracy.ts`: `withMeleeAccuracy()` prepends `MELEE_ACCURACY_RULES` to every coaching system prompt (applied in `llm.ts`). Edit the rules there, not per-prompt.
- `src/kenCombo.ts`: Single source of truth for the Ken Combo definition (`isKenCombo` for in-memory moves, `kenComboSql` / `REPAIR_KEN_COMBOS_SQL` for persisted `conversions.moves_json`). `techniqueClips.ts` and the replay-search/character stats must route through it — never re-implement the move-ID check.
- `src/cornerman*.ts`, `src/playMode.ts`, `src/playGameOnlyLayout.ts`, `src/playEdgePeek.ts`: Play Mode / live Cornerman coaching logic (live event detection, stats, popup/voice settings, layout math). Main-process side lives in `src/main/playSession.ts`, `playPresentation.ts` and `handlers/{play,cornerman,voice}.ts`; renderer side in `hooks/useCornermanCoach.ts`, `usePlayHost.ts` etc.
- `src/playInput.ts`, `src/playInputTracker.ts`, `src/main/playInputStream.ts`: Play Mode's live input display. The main process reads the hosted Dolphin's local spectator stream (slippi-js `DolphinConnection` + `SlpStream`, port from Dolphin.ini via `slippiReplaySetup.ts`), connected only while Melee runs AND the module is on screen. `PlayInputTracker` forwards the LOCAL player's pre-frame inputs only (frames at or below the last shown are rollback re-sends and are skipped, which is valid for the local player alone); an unidentified player keeps the display dark. Channels `play:inputWatch` / `play:input` / `play:inputStatus`; renderer side is `hooks/usePlayInput.ts` and `components/controller/WireframeController.tsx` (region geometry in `wireframeLayout.ts`).
- `src/playRecord.ts`: Play Mode's Session record module (stream win/loss counter). The window opens at the later of 6 AM local (`PLAY_RECORD_DAY_START_HOUR`) and `config.playRecordResetAt`; `tallyPlayRecord` counts stored `games.result` values for games that STARTED in it, compared by parsed time (the SQL date floor in `db.ts getPlayRecordGames` is only a pre-filter). Draws are counted apart and neither extend nor end the streak; games without `played_at` or stored for another player are excluded. Channels `play:record` / `play:recordReset`; renderer `components/PlaySessionRecord.tsx`.
- `src/obsOverlay.ts`, `src/main/obsOverlayServer.ts`, `src/renderer/overlay.html` + `overlay.tsx` + `overlay/`: OBS browser-source overlays (record, inputs, set, stats, alerts, and the `left`/`right` stream sidebars). The server binds 127.0.0.1, answers GET only, refuses any other Host header and sends no CORS header outside development; keep it read-only. The page is a second Vite entry with no preload bridge: everything it draws arrives as server-sent events (`ObsOverlayPayloads`), and it draws nothing while disconnected. In development the server redirects to Vite (`?api=`). An overlay must show exactly what its Play Mode module shows, so build both from the same functions (`playRecordStreakText`, `formatLiveStatValue`, `createPlayInputPainter`, `playRecentFormView`). Events are either state (cached and replayed to a source that connects) or moments (`OBS_MOMENT_EVENTS`: `input`, `alert`; never replayed). The sidebars mirror `config.playLayout` through `obsSidebars`; a module with nothing to show is left out (`obsVisibleSidebarPanels`), and a new Play Mode module must be given a case there or added to `OBS_SIDEBAR_HIDDEN_PANELS` (a test fails until it is). Stream wording replaces the alert's "You" with the player's tag (`obsAlertText`) and changes nothing else.
- `src/obsRemote.ts`, `src/main/obsRemoteClient.ts`, `src/main/obsAutomation.ts`: OBS remote control over obs-websocket 5 (Electron's built-in `WebSocket`, no dependency). `shouldSaveObsReplay` decides which live alerts save the replay buffer; `advanceObsGamePhase` turns the live-stats stream into game start/end for scene switches. The client retries when OBS is unreachable and stops when OBS itself rejects it (close codes 4009/4010/4011) until settings are saved again. `obsRemotePassword` is redacted to a presence flag by `handlers/config.ts`, like `apiKeys`.
- `src/obsScene.ts`, `src/main/obsSceneSetup.ts`: the "Create the MAGI scene in OBS" button (`obs:setupScene`). `planObsScene` lays out a 4:3 game, the two sidebars and the alert popups from the OBS canvas size; `setUpObsScene` creates them over obs-websocket. It must stay additive and idempotent: only the scene `MAGI` and inputs named `MAGI …`, never `SetCurrentProgramScene`, never another scene's items, and a second run updates in place and keeps the game window the player chose. OBS setting names used there (`window_capture` `priority` 2 = match by executable, `browser_source` `url`/`width`/`height`, transform keys) come from the OBS and obs-websocket sources; check them there before changing.
- `src/main/liveFeed.ts`: in-process feed (set, stats, alerts, inputs, record changes, saved config keys) that `handlers/{cornerman,play,watcher,config}.ts` publish to and `handlers/obs.ts` consumes. A handler that already sends a live fact to the window publishes it here too; consumers must not be imported by publishers.
- `src/llm.ts`: Multi-provider LLM abstraction (OpenRouter, Gemini, Anthropic, OpenAI, ChatGPT-plan OAuth, local; ChatGPT code in `chatgpt*.ts` + `main/chatgpt.ts`). `proxy/worker.ts` is a standalone Cloudflare Worker (OpenAI key proxy with rate limiting/HMAC, deployed via wrangler) — its header comments reference `src/llm.ts`, but nothing in `src/` currently calls it; treat as separate/legacy unless wiring is re-added. All share: system prompt + user prompt → text. Streaming variants emit incremental chunks back to the renderer over IPC.
- `src/llmProviders.ts`: Provider metadata (display names, default models, model-list endpoints). When adding a provider, both files must be updated together; the renderer's Settings page reads from this.
- `src/llmQueue.ts`: Queued LLM calls to prevent concurrent overload, with 429 backoff.
- `src/db.ts`: SQLite via better-sqlite3. Data dir: `~/.magi-melee/`, DB file: `magi.db`. Tables: `player_profile`, `sessions`, `games`, `game_stats`, `coaching_analyses`, `character_signature_stats`, `highlights`, `schema_version`. Migrations are a versioned array (latest is past v15 — check the tail of the list in `db.ts`), forward-only and gated by `schema_version`; add a new migration rather than mutating existing ones. The event tables (conversions, stock_deaths, habit_instances, throw_di, recovery_spans, shield_blocks, whiff_events) were added in v10–v14, so older games need the backfill CLI.
- `src/config.ts`: JSON config at `~/.magi-melee/config.json`. Stores target player, API keys, replay folder, theme.
- `src/importer.ts` / `src/import-cli.ts`: Bulk imports replay folders, hashes files for SHA-256 dedup, inserts into DB, optionally triggers LLM analysis. CLI is a thin wrapper around the same engine the IPC import handler uses.
- `src/replayAnalyzer.ts`: Single-replay analysis with DB caching (hash-based dedup, skips LLM if cached).
- `src/watcher.ts`: chokidar file watcher for live replay folder monitoring.
- `src/detect-sets.ts`: Groups replays into tournament-style sets by player matchup and time proximity (15-minute window).
- `src/parsePool.ts` / `src/parseWorker.ts`: Worker-based parallel .slp parsing. Workers run in Node `worker_threads`; bumping pool size affects import throughput vs. memory.
- `src/player-profile.ts`: Standalone CLI (`npx tsx src/player-profile.ts <tag>`) — archetype detection and radar stats. Not imported by the app.
- `src/stats.ts`: Standalone CLI (`npx tsx src/stats.ts <overview|sets|analysis>`) that prints DB stats. Not imported by the app.
- `src/setup.ts`: Standalone first-run setup CLI (`npx tsx src/setup.ts --tag ... --folder ...`). `watcher.ts` and `pipeline-cli.ts` point users here in their error messages.
- `src/mcp-server.ts`: Model Context Protocol server exposing replay/coaching data to external MCP clients via `@modelcontextprotocol/sdk`. Not started by the Electron app by default — runnable standalone for integrations.

### Renderer Pages

`Dashboard`, `Sessions`, `Library` (history + filters, with `pages/library/` subviews), `Trends`, `Characters`, `Oracle` (persistent chat with recent-games context), `Practice` (LLM-generated drill plans), `Rivals` (opponent dossiers), `GameTheater` (replay viewer), `Cornerman` (live coaching history; live delivery also runs in Play Mode panels), `Settings`, `SetupWizard`, `PlayMode` — each in `src/renderer/pages/`.

Key components in `src/renderer/components/`:
- `LiquidShell.tsx`: App chrome / navigation for analysis pages, with a featured Play Mode entry; theme state is applied in App.tsx
- `CoachingCards.tsx`: Parsed markdown coaching display with collapsible sections, section icons, timestamp links
- `CoachingModal.tsx`: Full-page coaching modal with LLM streaming, scope info
- `ReplayPlayer.tsx` (+ `useReplayPlayerStore`, `styles/replay-player.css`): Embedded Dolphin playback surface (uses `embeddedReplay` IPC + `win32Embed` on Windows)
- `RadarChart.tsx`: 6-axis player radar (neutral, conversion, L-cancel, recovery, edgeguard, DI)
- `CommandPalette.tsx`: Ctrl+K quick navigation and import
- `StockTimeline.tsx`: Visual stock progression timeline
- `TweaksPanel.tsx`: Live developer/user tweak panel
- `ErrorBoundary.tsx`, `NavIcons.tsx`, plus shared primitives in `components/ui/`

## TypeScript Configuration

- **CommonJS project** (`"type": "commonjs"` in package.json)
- `"module": "nodenext"`, `"strict": true`, `"noUncheckedIndexedAccess": true`, `"exactOptionalPropertyTypes": true`
- Main/preload compiled via `tsconfig.main.json` (extends base, outputs to `dist/main/`)
- Renderer excluded from main tsconfig; built by Vite with `@vitejs/plugin-react`
- Use `@slippi/slippi-js/node` entry point (not the default export)

## Critical: slippi-js Conversion Semantics

- `conversion.playerIndex` = the **victim** (player who received damage), NOT the attacker
- `conversion.moves[].playerIndex` = the attacker
- To get "conversions I landed": filter where `c.playerIndex === opponentIndex`
- `overall.openingsPerKill`: `count` = openings, `total` = kills
- `overall.damagePerOpening`: `count` = total damage, `total` = openings

## Adding a new IPC channel

A single IPC channel touches four files; missing any one of them produces silent failures:

1. Implement the handler in `src/main/handlers/<area>.ts`
2. Register it: handlers are `registerXxxHandlers(safeHandle)` functions called from `setupIPC()` in `src/main/ipc.ts` — use the injected `safeHandle` (not raw `ipcMain.handle`) and `validatePath()` for any renderer-supplied path; a brand-new handler file must also be imported and called in `setupIPC()`
3. Expose it on `window.clippi` in `src/preload/index.ts`
4. Type it on the `Window` interface in `src/renderer/global.d.ts`

The renderer can only see what `preload/index.ts` exposes — adding the handler alone won't reach the UI.

## Tests

Vitest with global APIs enabled, looking at `tests/**/*.test.ts` (fixtures in `tests/fixtures/`). Suites roughly mirror source modules (`pipeline`, `frameEvents`, `measuredDI`, `recoveryEvents`, `shieldEvents`, `whiffEvents`, `kenCombo`, `db`, `importer`, `config*`, `llm*`, `cornerman*`, `play*`, `replay*`, stores, etc.). Add positive **and** negative regression tests when changing parsing, importer, DB, config, pipeline, detector, or store behavior (required by CONTRIBUTING.md).

## Releases

Meaningful user-facing changes need a new semver in `package.json` **and** the root/package entries of `package-lock.json`, plus a `CHANGELOG.md` entry and README version; `npm run verify:release` enforces agreement. Building a local artifact does not authorize publishing or tagging. Further detail: `AGENTS.md`, `CONTRIBUTING.md`, `docs/DEVELOPMENT.md`, and Melee evidence notes in `docs/melee-accuracy.md`.

## Environment

- API keys loaded from `key.env` at project root (dev — `scripts/dev.js` injects them into `process.env`) or app resources (prod) — never commit this file. The renderer never sees raw keys; it calls main-process IPC which holds them.
- Config and DB live in `~/.magi-melee/`
- Test replays in `test-replays/`
- ESLint + Prettier are configured at the repo root; Prettier defaults are 2-space indent, semicolons, double quotes, trailing commas, `printWidth: 120`.

### First-run setup

`SetupWizard.tsx` at `#/setup` saves only its own profile/path fields and onboarding progress. `setupOnboarding.ts` decides whether a fresh installation needs the guide; existing profiles are preserved. `setupStatus.ts` checks filesystem access in the main process through `handlers/setup.ts`. Keep filesystem imports out of the renderer. Setup is optional and can be reopened from Settings. File checks do not establish game-image compatibility or AI availability.

Appearance options are Liquid, Telemetry, Tournament, and Light. Removed CRT/Amber IDs fall back to Liquid.

## Mandatory Melee technical accuracy rule

This rule applies to the assistant's reasoning, explanations, recommendations, research, code, UI, statistics, detectors, highlights, replay clips, and AI coaching: NEVER sacrifice Melee technical accuracy for simpler wording or a convenient implementation. It covers ALL Melee mechanics, characters, moves, inputs, timing, hitboxes, combos, recovery, DI/SDI, movement, matchups, and terminology, not only named combos.

- Verify uncertain mechanics against primary evidence (game/frame data, replay inputs, maintained Slippi source, or documented tests). Research deeply when necessary. State uncertainty instead of guessing.
- Preserve exact move order, timing, input, character, and kill requirements. Do not infer a mechanic from a looser hit sequence or substitute one technical term for another.
- A detector may display a named technique as confirmed only when its evidence establishes every required condition. Otherwise describe exactly the observed sequence, or explicitly mark it unverified. An approximation is not a confirmed technique.
- Make definitions consistent across parsing, stored historical data, live alerts, search, counts, clips, labels, and coaching prompts. Add positive and negative regression tests before claiming a detector is corrected.
- Project Ken Combo rule, explicitly required by the user: the finishing sequence must be FAIR → FAIR → DAIR, and that final DAIR must take the stock. A nonlethal sequence, a single FAIR → DAIR, a different finishing move, or a different move inserted in the finishing sequence does NOT count. There is one Ken Combo stat; do not create a separate "Ken Combo Kills" category.
- Plain-language explanations may clarify technical terms; they must never change the technical meaning. Discuss uncertain or disputed definitions explicitly instead of silently broadening them.

### Play Mode presentation

Fullscreen shows configured information in the unused side space around the largest 4:3 game. `playGameOnlyLayout.ts` computes those bars independently of panel visibility. When half the unused width is under `MIN_GAME_ONLY_PANEL_WIDTH` but all of it is not (16:10, 3:2), `bars` is `"single"`: the game keeps its size against one edge and both sidebars' modules share one bar (`gameOnlySingleSide` picks the side). `playLayout.gameOnlyPanelMode` defaults to visible; auto-hide and the no-room fallback reuse edge reveal. Game paths and the Cornerman enable switch live in Settings → Play Mode settings. The main renderer's `useCornermanCoach` owns card delivery, live alerts, and voice across routes. There is no separate Cornerman window or overlay IPC.
