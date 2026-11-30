// How coaching answers are worded. The model repeats whatever labels the
// prompt hands it, so the data blocks say what happened in plain words and
// every coaching prompt carries the same LANGUAGE rules. Plain wording must
// not loosen a definition: the conditions behind each number stay in the text.

import { describe, it, expect } from "vitest";
import path from "path";
import fs from "fs";
import { processGame } from "../src/pipeline";
import {
  assembleUserPrompt,
  SYSTEM_PROMPT,
  SYSTEM_PROMPT_AGGREGATE,
  SYSTEM_PROMPT_CAREER,
  SYSTEM_PROMPT_SCOUT,
  SYSTEM_PROMPT_SESSION,
  SYSTEM_PROMPT_ORACLE,
  SYSTEM_PROMPT_PRACTICE,
  PLAIN_LANGUAGE_RULES,
} from "../src/pipeline/prompt";
import { formatRecurringPatterns, formatPatternBreakdown, type PatternData } from "../src/pipeline/patterns";
import type { GameResult } from "../src/pipeline";

const FIXTURES = path.resolve(__dirname, "fixtures");
const replays = fs
  .readdirSync(FIXTURES)
  .filter((f) => f.endsWith(".slp"))
  .sort()
  .map((f) => path.join(FIXTURES, f));
const results = replays.map((file, i) => processGame(file, i + 1));
const tag = results[0]!.gameSummary.players[0].tag;

/** Labels the model used to repeat back ("window-taking", "uptake", "the same recognition gap"). */
const ANALYST_LABELS =
  /punish windows?|free-punish|\bcaptured?\b|capture rate|left on the table|\bexposure\b|METRONOMIC|DJ burned|deepest commitment|unsafe challenges?|correct holds?|\bledger\b|\baudit\b|low-yield|lowYield|\buptake\b|\bleaks?\b/i;

const PROSE_PROMPTS: [string, string][] = [
  ["game/set", SYSTEM_PROMPT],
  ["aggregate", SYSTEM_PROMPT_AGGREGATE],
  ["career", SYSTEM_PROMPT_CAREER],
  ["scout", SYSTEM_PROMPT_SCOUT],
  ["session", SYSTEM_PROMPT_SESSION],
  ["oracle", SYSTEM_PROMPT_ORACLE],
];

/** The rules name the banned words; everything else in a prompt must not use them. */
function withoutBannedWordList(prompt: string): string {
  return prompt
    .split("\n")
    .filter(
      (line) =>
        !line.includes("Never write:") &&
        !line.includes("Never as a statistic with a name") &&
        !line.includes('Not "Uptake is lowest'),
    )
    .join("\n");
}

type Whiff = GameResult["frameEvents"]["whiffs"][number];
type ShieldBlock = GameResult["frameEvents"]["shieldBlocks"][number];

function whiff(whifferSlot: 0 | 1, attackLabel: string, punished: boolean, reactionDelay: number | null): Whiff {
  return {
    whifferSlot,
    startFrame: 100,
    vulnerableEndFrame: 140,
    attackLabel,
    attackKind: "grounded",
    minDistance: 12,
    opportunity: true,
    punished,
    reactionDelay,
  };
}

function finalBlock(stringId: number, attackLabel: string, frameGap: number, grade: string): ShieldBlock {
  return {
    defenderSlot: 0,
    blockFrame: 200 + stringId * 100,
    attackKind: "aerial",
    attackLabel,
    defenderActionableFrame: 220,
    attackerActionableFrame: 220 + frameGap,
    frameGap,
    inGrabRange: true,
    choice: grade === "punish-taken" ? "grab OOS" : "hold shield",
    grade,
    stringId,
    stringFinal: true,
    punishedAttacker: grade === "punish-taken",
    gotHit: grade === "unsafe-challenge",
  };
}

/**
 * The first fixture game with known misses and blocks added for the player
 * in slot 0, so the per-game lines that need at least two examples print.
 */
function gameWithMissesAndBlocks(): GameResult {
  const base = results[0]!;
  return {
    ...base,
    frameEvents: {
      ...base.frameEvents,
      whiffs: [
        whiff(1, "fsmash", true, 14),
        whiff(1, "fsmash", false, null),
        whiff(1, "dash attack", false, null),
        whiff(0, "grab", true, null),
        whiff(0, "grab", false, null),
      ],
      shieldBlocks: [
        finalBlock(1, "nair", 12, "punish-taken"),
        finalBlock(2, "nair", 10, "punish-missed"),
        finalBlock(3, "nair", 9, "punish-missed"),
        finalBlock(4, "dair", -3, "unsafe-challenge"),
        finalBlock(5, "dair", -1, "neutral"),
      ],
    },
  };
}

function fullPatterns(label: string, games: number): PatternData {
  return {
    label,
    games,
    currentGames: games,
    habits: [
      { situation: "ledge", option: "roll", total: 40, punishedOf: 40, punished: 12 },
      { situation: "oos", option: "grab OOS", total: 30, punishedOf: 30, punished: 9 },
    ],
    deaths: {
      total: 40,
      verdicts: { NO_DI: 16, GOOD_DI: 20, FAILED_RECOVERY: 4 },
      resourceFaults: 3,
      byKiller: [{ move: "upsmash", count: 12, avgPercent: 104, noDI: 6, wrongDI: 2, helpfulDI: 4, failedRecovery: 0 }],
    },
    throwDI: [{ direction: "up", total: 30, noDI: 12 }],
    whiffCapture: { opportunities: 60, punished: 18, unpunishedByMove: [{ move: "fsmash", count: 14 }] },
    whiffExposure: [{ move: "dash attack", opportunities: 25, punished: 11 }],
    shieldDefense: {
      graded: 50,
      taken: 14,
      missed: 36,
      byMove: [{ move: "nair", graded: 30, taken: 6, missed: 24 }],
    },
    shieldPressure: { graded: 45, unsafe: 20, punished: 8 },
    recovery: {
      spans: 80,
      died: 22,
      routes: [
        { route: "high", total: 30, died: 4 },
        { route: "low", total: 35, died: 15 },
      ],
      djEarly: 20,
      djEarlyDied: 9,
    },
    edgeguard: {
      opportunities: 90,
      kills: 25,
      byDepth: [
        { depth: "onstage", total: 40, kills: 5 },
        { depth: "ledge", total: 20, kills: 6 },
        { depth: "shallow", total: 20, kills: 8 },
        { depth: "deep", total: 10, kills: 6 },
      ],
    },
  };
}

describe("shared LANGUAGE rules", () => {
  it("POSITIVE: every prose coaching prompt carries the same rules", () => {
    for (const [name, prompt] of PROSE_PROMPTS) {
      expect(prompt, name).toContain(PLAIN_LANGUAGE_RULES);
    }
  });

  it("POSITIVE: the rules ask for events with counts and name the labels that must not be repeated", () => {
    expect(PLAIN_LANGUAGE_RULES).toContain("Say what happened as an event, with its count");
    for (const word of ["uptake", "window-taking", "recognition gap", "capture rate", "exposure", "leak"]) {
      expect(PLAIN_LANGUAGE_RULES).toContain(word);
    }
  });

  it("POSITIVE: the game's own terms stay, explained once, with their meaning unchanged", () => {
    expect(PLAIN_LANGUAGE_RULES).toContain("Use the game's own terms (DI, tech in place, out of shield");
    expect(PLAIN_LANGUAGE_RULES).toContain("explain it in a few words inside the same sentence");
    expect(PLAIN_LANGUAGE_RULES).toContain("An explanation never changes what the term means.");
    expect(PLAIN_LANGUAGE_RULES).toContain("Keep every condition the data states");
  });

  it("NEGATIVE: the JSON-only practice prompt is not given prose rules", () => {
    expect(SYSTEM_PROMPT_PRACTICE).not.toContain("LANGUAGE");
  });

  it("NEGATIVE: outside the banned-word list, no prompt instruction uses the analyst labels itself", () => {
    for (const [name, prompt] of PROSE_PROMPTS) {
      expect(withoutBannedWordList(prompt), name).not.toMatch(ANALYST_LABELS);
    }
  });
});

describe("definitions survive the plain wording", () => {
  it("POSITIVE: a chance to hit back after blocking keeps its three conditions and is not called guaranteed", () => {
    for (const prompt of [SYSTEM_PROMPT, SYSTEM_PROMPT_AGGREGATE, SYSTEM_PROMPT_CAREER]) {
      expect(prompt).toContain(
        'A chance to hit back after blocking means "could act at least 8 frames before the attacker, who was grounded within estimated grab distance"',
      );
      expect(prompt).toContain("call it a chance, not a guaranteed punish you always must take");
      expect(prompt).toContain(
        '"Did not punish" covers holding shield, moving away, and attacking without hitting the attacker.',
      );
    }
  });

  it("POSITIVE: the per-game shield line states who could act first and the same three conditions", () => {
    const prompt = assembleUserPrompt(results, tag);
    expect(prompt).toContain(
      "Chances to hit back after the last blocked hit (could act at least 8 frames before the attacker, who was grounded within estimated grab distance): punished",
    );
    expect(prompt).toMatch(/on average (defender|attacker) could act \d+(\.\d+)? frames? first/);
    expect(prompt).toContain(
      "Attacked or grabbed out of shield when the attacker could act at least 2 frames first, and got hit:",
    );
  });

  it("NEGATIVE: the per-game shield line no longer prints a signed frame gap", () => {
    expect(assembleUserPrompt(results, tag)).not.toMatch(/avg gap [+-]?\d/);
  });

  it("POSITIVE: the history block keeps the shield and whiff definitions next to the plain labels", () => {
    const text = formatRecurringPatterns({ character: fullPatterns("all Marth", 120), matchup: null }).join("\n");
    expect(text).toContain(
      "After blocking — the last blocked hit of a string, when you could act at least 8 frames before the attacker, who was grounded within estimated grab distance:",
    );
    expect(text).toContain("  You punished: all Marth 28% of 50");
    expect(text).toContain("Most often not punished after blocking (all Marth): nair — not punished 24 of 30");
    expect(text).toContain("misses inside a combo and offstage recovery specials are not counted");
    expect(text).toContain(
      "Opponent missed an attack in range while you could act — you punished: all Marth 30% of 60",
    );
    expect(text).toContain("coming back low — lost the stock: all Marth 43% of 35");
    expect(text).toContain("stocks taken when the furthest you went was: went deep offstage: all Marth 60% of 10");
  });
});

describe("data blocks say what happened", () => {
  it("NEGATIVE: a single game's data block has none of the analyst labels", () => {
    for (const result of results) {
      expect(assembleUserPrompt([result], tag)).not.toMatch(ANALYST_LABELS);
    }
  });

  it("NEGATIVE: a set's data block has none of the analyst labels", () => {
    expect(assembleUserPrompt(results, tag)).not.toMatch(ANALYST_LABELS);
  });

  it("NEGATIVE: the history comparison and the per-scope rows have none of the analyst labels", () => {
    const history = fullPatterns("all Marth", 120);
    const matchup = fullPatterns("vs Fox", 40);
    expect(formatRecurringPatterns({ character: history, matchup }).join("\n")).not.toMatch(ANALYST_LABELS);
    expect(formatPatternBreakdown([history, matchup]).join("\n")).not.toMatch(ANALYST_LABELS);
  });

  it("POSITIVE: recoveries, edgeguards and misses read as events", () => {
    const prompt = assembleUserPrompt(results, tag);
    expect(prompt).toMatch(
      /recovering: offstage \d+ times — grabbed ledge \d+, landed on stage \d+, lost the stock \d+/,
    );
    expect(prompt).toMatch(
      /edgeguarding — stocks taken \/ opponent recoveries, by the furthest .+ went \(few examples/,
    );
    expect(prompt).toMatch(/(stayed on stage|went to the ledge|went just offstage|went deep offstage) \d+\/\d+/);
  });

  it("POSITIVE: misses and blocks read as events, from the side of whoever could act", () => {
    const prompt = assembleUserPrompt([gameWithMissesAndBlocks()], tag);
    expect(prompt).toContain("--- Missed attacks (whiffs) and whether they were punished");
    expect(prompt).toContain(
      `${tag} punishing misses: the opponent missed an attack in range, with ${tag} able to act and enough time to react, 3 times — punished 1; not punished: fsmash x1, dash attack x1; when punished, ${tag}'s attack started a median 14 frames after the missed attack started`,
    );
    expect(prompt).toContain(
      `${tag} own misses: missed an attack in range, with the opponent able to act and enough time to react, 2 times — the opponent punished 1 (most often: grab x2)`,
    );
    expect(prompt).toContain(
      "punished 1, did not 2. Attacked or grabbed out of shield when the attacker could act at least 2 frames first, and got hit: 1.",
    );
    expect(prompt).toContain("nair x3 (on average defender could act 10.3 frames first, not punished 2, punished 1)");
    expect(prompt).toContain("dair x2 (on average attacker could act 2 frames first)");
  });

  it("NEGATIVE: the added misses and blocks bring no analyst labels with them", () => {
    expect(assembleUserPrompt([gameWithMissesAndBlocks()], tag)).not.toMatch(ANALYST_LABELS);
  });

  it("POSITIVE: the per-scope row names each measure in full", () => {
    expect(formatPatternBreakdown([fullPatterns("vs Fox", 40)])).toEqual([
      "  vs Fox (40 games): ledge, knockdown and out-of-shield options that got punished 30% of 70; lost stocks with no DI input 40% of 40; their missed attacks in range that you punished 30% of 60; chances to hit back after blocking that you punished 28% of 50; your recoveries that ended in a lost stock 28% of 80; their recoveries where you took the stock 28% of 90",
    ]);
  });
});
