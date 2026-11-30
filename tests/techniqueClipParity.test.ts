import { describe, expect, it } from "vitest";
import type { FramesType } from "@slippi/slippi-js/node";
import { countSpecialHits, detectSignatureStats } from "../src/pipeline/signatureStats";
import type { KenComboStats } from "../src/pipeline/types";
import { isKenCombo } from "../src/kenCombo";
import { techniqueActionRange } from "../src/techniqueClips";
import { techniqueClipSource } from "../src/characterTechniqueExamples";
import { conversion, move } from "./helpers/syntheticFrames";

// The clip matchers in techniqueClips.ts restate the counters in
// pipeline/signatureStats.ts. This test holds the two together: for every
// character, a combo is counted towards a move-list stat if and only if the
// same combo yields a clip for that stat.

const CHARACTERS = [
  "Fox",
  "Falco",
  "Marth",
  "Sheik",
  "Falcon",
  "Puff",
  "ICs",
  "Peach",
  "Samus",
  "Pikachu",
  "Luigi",
  "Mario",
  "Doc",
  "Yoshi",
  "Ganon",
  "Link",
  "YLink",
  "Zelda",
  "Roy",
  "Mewtwo",
  "G&W",
  "Ness",
  "Bowser",
  "Kirby",
  "DK",
  "Pichu",
];

// Tilts, smashes, aerials, specials, pummel and throws, plus a jab and a dash attack as noise.
const MOVE_IDS = [2, 6, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 52, 53, 54, 55, 56];
const DAMAGES = [1, 7, 8, 12, 25];
const COMBOS_PER_CHARACTER = 6000;

/** mulberry32: a fixed seed keeps a failure reproducible. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomCombo(rand: () => number) {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  const length = 1 + Math.floor(rand() * 12);
  const ids: number[] = [];
  for (let i = 0; i < length; i++) {
    // Repeat the previous hit often enough that strings, multi-shines and wobbles occur.
    ids.push(i > 0 && rand() < 0.6 ? ids[i - 1]! : pick(MOVE_IDS));
  }
  return conversion({
    didKill: rand() < 0.5,
    moves: ids.map((id, i) => move(id, 200 + i * 25, pick(DAMAGES))),
  });
}

describe("clip matchers agree with the signature stat counters", () => {
  const emptyFrames: FramesType = {};

  it.each(CHARACTERS)("%s", (character) => {
    const rand = prng(0x4d414749 + character.length * 7919 + character.charCodeAt(0));
    const seenPositive = new Set<string>();
    const checkedKeys = new Set<string>();

    for (let n = 0; n < COMBOS_PER_CHARACTER; n++) {
      const combo = randomCombo(rand);
      const stats = detectSignatureStats({
        character,
        playerIndex: 0,
        opponentIndex: 1,
        myConversions: [combo],
        specialHits: countSpecialHits([combo]),
        turnipPullStats: null,
        kenComboStats: { total: isKenCombo(combo.moves, combo.didKill) ? 1 : 0 } as KenComboStats,
        frames: emptyFrames,
        lastFrame: 600,
        stageId: 31,
      });
      expect(stats).not.toBeNull();

      for (const [key, value] of Object.entries(stats!)) {
        if (typeof value !== "number" || techniqueClipSource(key) !== "moves") continue;
        checkedKeys.add(key);
        const clip = techniqueActionRange(key, combo.moves, combo.didKill, { gameValue: value });
        // A longest-string stat of one hit is a count, not a string worth a clip.
        const counted = key === "longestBairString" ? value >= 2 : value > 0;
        if (counted) seenPositive.add(key);
        if (counted !== (clip !== null)) {
          throw new Error(
            `${character}.${key}: counter says ${value}, clip is ${clip ? "cut" : "missing"} for ` +
              `[${combo.moves.map((m) => `${m.moveId}:${m.damage}`).join(", ")}] didKill=${combo.didKill}`,
          );
        }
      }
    }

    // The random combos must actually exercise every stat, or the agreement above proves nothing.
    expect(checkedKeys.size).toBeGreaterThan(0);
    expect([...checkedKeys].filter((key) => !seenPositive.has(key))).toEqual([]);
  });
});
