// The per-moment evidence the game/set coaching prompt carries: what opened
// each player up, when each punished option happened and what it cost, and the
// hit that took each stock, named exactly. Nothing here is a new detector;
// these lines restate frameEvents records, so the tests pin both the wording
// and that a line only appears when its record supports it.

import { describe, it, expect } from "vitest";
import path from "path";
import type { FramesType } from "@slippi/slippi-js/node";
import { processGame, type GameResult } from "../src/pipeline";
import { assembleUserPrompt, SYSTEM_PROMPT, COACHING_PROMPT_VERSION } from "../src/pipeline/prompt";
import { habitPunishCost, type ConversionRecord, type RecoverySpan } from "../src/pipeline/frameEvents";
import {
  formatLostRecoveryMoments,
  formatOpenerSummary,
  formatOpeningLog,
  formatPunishedOptionMoments,
  formatUnpunishedBlockMoments,
  formatUnpunishedMissMoments,
} from "../src/pipeline/gameEvidence";
import { ITEM_THROW_MOVE_ID } from "../src/peachItems";

const FIXTURES = path.resolve(__dirname, "fixtures");
const game1 = processGame(path.join(FIXTURES, "game1.slp"), 1);
const game2 = processGame(path.join(FIXTURES, "game2.slp"), 2);
const tag = game1.gameSummary.players[0].tag;
const opponent = game1.gameSummary.players[1].tag;
const tags: [string, string] = [tag, opponent];
const characters: [string, string] = ["Peach", "Mewtwo"];

/**
 * game1 with its one kill (dtilt, dtilt, dsmash at 122% → 148%) finished by a
 * stitch face turnip instead of the dsmash: the last hit becomes an item
 * throw, the item stream's verdict is supplied as an itemHits record, and the
 * stored names that only know the move id ("misc") are set the way the
 * pipeline would have produced them.
 */
function gameWonByStitchFace(): GameResult {
  const kill = game1.frameEvents.conversions.find((c) => c.didKill)!;
  const lastHit = kill.moves[kill.moves.length - 1]!;
  const players = game1.gameSummary.players;
  return {
    ...game1,
    gameSummary: {
      ...game1.gameSummary,
      players: [
        players[0],
        { ...players[1], stocks: players[1].stocks.map((s) => (s.killMove ? { ...s, killMove: "misc" } : s)) },
      ],
    },
    frameEvents: {
      ...game1.frameEvents,
      conversions: game1.frameEvents.conversions.map((c) =>
        c === kill
          ? {
              ...c,
              lastMoveId: ITEM_THROW_MOVE_ID,
              moves: c.moves.map((m) => (m === lastHit ? { ...m, moveId: ITEM_THROW_MOVE_ID, damage: 34 } : m)),
            }
          : c,
      ),
      stocks: game1.frameEvents.stocks.map((s) => (s.died ? { ...s, killerMoveId: ITEM_THROW_MOVE_ID } : s)),
      itemHits: [
        ...game1.frameEvents.itemHits,
        {
          attackerSlot: 0,
          frame: lastHit.frame,
          item: "turnip",
          face: "stitch face",
          label: "stitch face turnip",
          damage: 34,
          victimPercentBefore: 114,
          tookStock: true,
        },
      ],
    },
  };
}

describe("a stock taken with a stitch face turnip", () => {
  const prompt = assembleUserPrompt([gameWonByStitchFace()], tag);

  it("POSITIVE: the opening that took the stock ends with the stitch face turnip", () => {
    expect(prompt).toContain(
      `[0:43] ${tag} opened with dtilt (won neutral), opponent at 122% — 3 hits for 26% and took the stock at 148%: dtilt x2, stitch face turnip`,
    );
  });

  it("POSITIVE: the item hit is listed with its damage and the stock it took", () => {
    expect(prompt).toContain("[0:47] stitch face turnip hit for 34% with the opponent at 114% and took the stock");
  });

  it("POSITIVE: the death and the opponent's stock summary name it as the final hit", () => {
    expect(prompt).toContain("died at 148% off the left side, final hit stitch face turnip — no DI input");
    expect(prompt).toContain('"killMove":"stitch face turnip"');
  });

  it("NEGATIVE: nothing in that game's data calls the hit misc any more", () => {
    expect(prompt).not.toMatch(/\bmisc\b/);
  });

  it("NEGATIVE: with the item unidentified the hit is not given a name", () => {
    const game = gameWonByStitchFace();
    const unidentified = { ...game, frameEvents: { ...game.frameEvents, itemHits: [] } };
    const text = assembleUserPrompt([unidentified], tag);
    expect(text).toContain("dtilt x2, thrown item (which one was not identified)");
    expect(text).toContain("final hit thrown item (which one was not identified)");
    expect(text).not.toContain("stitch face turnip");
  });

  it("NEGATIVE: the real game, finished by a dsmash, still says dsmash", () => {
    const real = assembleUserPrompt([game1], tag);
    expect(real).toContain("took the stock at 148%: dtilt x2, dsmash");
    expect(real).toContain("final hit dsmash");
    expect(real).toContain('"killMove":"dsmash"');
  });
});

describe("openings", () => {
  it("POSITIVE: every opening is listed in order with how it started, the percent, and the hits", () => {
    expect(formatOpeningLog(game1.frameEvents, tags, characters, false)).toEqual([
      `[0:03] ${tag} opened with dash attack (won neutral), opponent at 0% — 2 hits for 10%: dash attack, jab`,
      `[0:05] ${tag} opened with dash attack (won neutral), opponent at 10% — 1 hit for 11%: dash attack`,
      `[0:07] ${tag} opened with dsmash (won neutral), opponent at 21% — 1 hit for 14%: dsmash`,
      `[0:10] ${opponent} opened with bair (won neutral), opponent at 0% — 1 hit for 11%: bair`,
      `[0:10] ${tag} opened with dsmash (hit back while the opponent's own punish was still going), opponent at 35% — 3 hits for 41%: dsmash, fthrow, dash attack`,
      `[0:20] ${tag} opened with dash attack (won neutral), opponent at 76% — 6 hits for 46%: dash attack, pummel, fthrow, turnip, dsmash, dash attack`,
      `[0:39] ${opponent} opened with getup attack (hit back while the opponent's own punish was still going), opponent at 11% — 1 hit for 5%: getup attack`,
      `[0:43] ${tag} opened with dtilt (won neutral), opponent at 122% — 3 hits for 26% and took the stock at 148%: dtilt x2, dsmash`,
    ]);
  });

  it("POSITIVE: the first hits are counted with the damage that followed and the stocks taken", () => {
    expect(formatOpenerSummary(game1.frameEvents, tags, characters)).toEqual([
      `${tag}'s 6 openings started with: dash attack 3 (average 22%), dsmash 2 (average 27%), dtilt 1 (26%, 1 took a stock)`,
      `${opponent}'s 2 openings started with: bair 1 (11%), getup attack 1 (5%)`,
    ]);
    expect(formatOpenerSummary(game2.frameEvents, tags, characters)[1]).toBe(
      `${opponent}'s 1 opening started with: bair 1 (11%)`,
    );
  });

  it("NEGATIVE: the short log for long sets drops openings under 20% that took no stock, and keeps the rest", () => {
    const short = formatOpeningLog(game1.frameEvents, tags, characters, true);
    expect(short.map((l) => l.slice(0, 6))).toEqual(["[0:10]", "[0:20]", "[0:43]"]);
    expect(short[2]).toContain("3 hits for 26% and took the stock");
  });

  it("POSITIVE: a one- or two-game review lists every opening; three games list only the ones that mattered", () => {
    const two = assembleUserPrompt([game1, game2], tag);
    expect(two).toContain("--- Every opening in order");
    const three = assembleUserPrompt(
      [game1, game2, { ...game2, gameSummary: { ...game2.gameSummary, gameNumber: 3 } }],
      tag,
    );
    expect(three).toContain("--- Openings that did 20% or more or took a stock, in order");
    expect(three).not.toContain("--- Every opening in order");
    // The counted summary still covers all of them.
    expect(three).toContain(`${tag}'s 6 openings started with:`);
  });
});

describe("what a punished option cost", () => {
  const noFrames = {} as FramesType;
  const habit = { playerSlot: 1 as const, frame: 1000, percent: 60 };
  const against = (overrides: Partial<ConversionRecord>): ConversionRecord => ({
    attackerSlot: 0,
    startFrame: 1010,
    endFrame: 1100,
    startPercent: 60,
    endPercent: 91.4,
    damage: 31.4,
    moveCount: 2,
    openerMoveId: 9,
    lastMoveId: 12,
    openingType: "neutral-win",
    didKill: false,
    moves: [
      { frame: 1010, moveId: 9, damage: 12 },
      { frame: 1050, moveId: 12, damage: 19.4 },
    ],
    ...overrides,
  });

  it("POSITIVE: a punish that started inside the window costs the percent from the situation to its end", () => {
    expect(habitPunishCost(habit, noFrames, 1, [against({})], 9000)).toEqual({ damage: 31, tookStock: false });
  });

  it("POSITIVE: a punish that was already running counts when it lands a hit inside the window", () => {
    const running = against({ startFrame: 900, startPercent: 30, endPercent: 148, didKill: true });
    expect(habitPunishCost(habit, noFrames, 1, [running], 9000)).toEqual({ damage: 88, tookStock: true });
  });

  it("NEGATIVE: a conversion that landed nothing in the window is not the punish", () => {
    const earlier = against({ startFrame: 900, moves: [{ frame: 905, moveId: 9, damage: 12 }] });
    const later = against({ startFrame: 1200, moves: [{ frame: 1200, moveId: 9, damage: 12 }] });
    expect(habitPunishCost(habit, noFrames, 1, [earlier, later], 9000)).toBeNull();
  });

  it("NEGATIVE: the player's own conversion is never their punish", () => {
    expect(habitPunishCost(habit, noFrames, 1, [against({ attackerSlot: 1 })], 9000)).toBeNull();
  });

  it("POSITIVE: the fixture's punished options carry the cost the opening log shows", () => {
    expect(formatPunishedOptionMoments(game1.frameEvents, tags)).toEqual([
      `${opponent}'s ledge options that got punished (2) — 15% taken across them: [0:16] getup attack at 68%, cornered, opponent close — took 8%; [0:37] getup attack at 115%, cornered, opponent close — took 7%`,
      `${opponent}'s out-of-shield options that got punished (2) — 27% taken and 1 stock lost across them: [0:07] hold shield at 21%, opponent close — took 14%; [0:47] grab OOS at 135%, opponent close — took 13% and lost the stock`,
    ]);
  });

  it("NEGATIVE: an option that was not punished has no cost and no moment line", () => {
    const unpunished = game1.frameEvents.habits.filter((h) => !h.punished);
    expect(unpunished.length).toBeGreaterThan(0);
    for (const h of unpunished) expect(h.punishDamage).toBeUndefined();
    expect(formatPunishedOptionMoments(game1.frameEvents, tags).join("\n")).not.toContain("knockdown");
  });

  it("POSITIVE: a punished option with no matched conversion is listed without a cost", () => {
    const events = {
      ...game1.frameEvents,
      habits: [
        {
          playerSlot: 0 as const,
          situation: "ledge" as const,
          option: "roll",
          frame: 600,
          percent: 44,
          cornered: false,
          pressured: false,
          punished: true,
        },
      ],
    };
    expect(formatPunishedOptionMoments(events, tags)).toEqual([
      `${tag}'s ledge options that got punished (1): [0:10] roll at 44%`,
    ]);
  });
});

describe("the other moments", () => {
  const span = (overrides: Partial<RecoverySpan>): RecoverySpan => ({
    playerSlot: 0,
    startFrame: 3000,
    endFrame: 3200,
    startX: 90,
    startY: 10,
    launchQuadrant: "right-high",
    djFrame: 3010,
    djEarly: true,
    route: "low",
    upbDelay: 60,
    airdodgeUsed: false,
    landing: "death",
    edgeguarderDepth: "shallow",
    edgeguarderInvincibleLedgeFrames: 0,
    contested: true,
    hitDuringRecovery: true,
    ...overrides,
  });

  it("POSITIVE: a recovery where the player was hit and lost the stock is a failed recovery", () => {
    const events = { ...game1.frameEvents, recoverySpans: [span({})] };
    expect(formatLostRecoveryMoments(events, tags)).toEqual([
      `${tag} recoveries that failed: [0:50] coming back low, double jump used in the first fifth of the recovery, hit during the recovery, ${opponent} went just offstage`,
    ]);
  });

  it("NEGATIVE: a stock lost straight off a kill hit is not reported as a failed recovery", () => {
    // game1's one death: dsmash at 148%, graded NO_DI, never hit while offstage.
    expect(game1.frameEvents.recoverySpans.some((r) => r.landing === "death")).toBe(true);
    expect(formatLostRecoveryMoments(game1.frameEvents, tags)).toEqual([]);
  });

  it("NEGATIVE: a recovery that made it back is not listed", () => {
    const events = { ...game1.frameEvents, recoverySpans: [span({ landing: "ledge" })] };
    expect(formatLostRecoveryMoments(events, tags)).toEqual([]);
  });

  it("POSITIVE: unpunished blocks and misses are listed with their timestamps, capped at six", () => {
    const block = (i: number) => ({
      defenderSlot: 0 as const,
      blockFrame: 1000 + i * 600,
      attackKind: "aerial" as const,
      attackLabel: "nair",
      defenderActionableFrame: 1020,
      attackerActionableFrame: 1032,
      frameGap: 12,
      inGrabRange: true,
      choice: "hold shield",
      grade: "punish-missed",
      stringId: i,
      stringFinal: true,
      punishedAttacker: false,
      gotHit: false,
    });
    const miss = (i: number, punished: boolean) => ({
      whifferSlot: 1 as const,
      startFrame: 2000 + i * 600,
      vulnerableEndFrame: 2040,
      attackLabel: "fsmash",
      attackKind: "grounded" as const,
      minDistance: 10,
      opportunity: true,
      punished,
      reactionDelay: null,
    });
    const events = {
      ...game1.frameEvents,
      shieldBlocks: Array.from({ length: 8 }, (_, i) => block(i)),
      whiffs: [miss(0, false), miss(1, true)],
    };
    const blocks = formatUnpunishedBlockMoments(events, tags);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatch(
      new RegExp(
        `^${tag.replace(".", "\\.")} did not punish after blocking: \\[0:17\\] blocked nair, could act 12 frames first, chose: hold shield; `,
      ),
    );
    expect(blocks[0]!.endsWith("; and 2 more")).toBe(true);
    expect(formatUnpunishedMissMoments(events, tags)).toEqual([
      `${tag} did not punish these misses by the opponent: [0:33] fsmash`,
    ]);
  });

  it("NEGATIVE: a punished chance, a mid-string block and a punished miss produce no line", () => {
    const events = { ...game1.frameEvents, shieldBlocks: [], whiffs: [] };
    expect(formatUnpunishedBlockMoments(events, tags)).toEqual([]);
    expect(formatUnpunishedMissMoments(events, tags)).toEqual([]);
  });
});

describe("the game prompt asks for the stocks to be told", () => {
  it("POSITIVE: a Stock by Stock section sits between The Read and Fix This First", () => {
    const read = SYSTEM_PROMPT.indexOf("## The Read");
    const stocks = SYSTEM_PROMPT.indexOf("## Stock by Stock");
    const fix = SYSTEM_PROMPT.indexOf("## Fix This First");
    expect(read).toBeGreaterThan(-1);
    expect(stocks).toBeGreaterThan(read);
    expect(fix).toBeGreaterThan(stocks);
    expect(SYSTEM_PROMPT).toContain(
      "Name the final hit exactly as the data names it, including an item such as a stitch face turnip.",
    );
  });

  it("POSITIVE: findings point at moments and use the measured cost", () => {
    expect(SYSTEM_PROMPT).toContain("and the timestamps of the clearest examples");
    expect(SYSTEM_PROMPT).toContain("the measured cost when the data gives one (percent taken, stocks lost)");
    expect(SYSTEM_PROMPT).toContain("Never invent one, and never move one to a different event.");
  });

  it("NEGATIVE: the timeline no longer claims to hold the only valid timestamps", () => {
    const prompt = assembleUserPrompt([game1], tag);
    expect(prompt).not.toContain("the only valid timestamps");
    expect(prompt).toContain("--- The moments behind the counts above");
  });

  it("POSITIVE: the cache version moved with the prompt", () => {
    expect(Number(COACHING_PROMPT_VERSION)).toBeGreaterThanOrEqual(6);
  });
});
