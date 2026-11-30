import { describe, expect, it } from "vitest";
import { hasTechniqueMatcher, techniqueActionRange, type TechniqueMove } from "../src/techniqueClips";
import { TECHNIQUE_EXPLANATIONS, techniqueClipSource } from "../src/characterTechniqueExamples";

// Every stat key detectSignatureStats (pipeline/signatureStats.ts) can return,
// by the evidence its counter reads. Adding a stat means adding it here, which
// forces a decision about whether it can link to clips.
const MOVE_LIST_STATS = [
  // Fox / Falco
  "multiShineCombos",
  "waveshineToUpsmash",
  "upthrowUpairs",
  "upthrowUpairKills",
  "drillShines",
  "pillarCombos",
  "pillarKills",
  "shineGrabs",
  // Marth / Roy
  "kenCombos",
  "chainGrabs",
  "fsmashKills",
  "blazerKills",
  "counterCount",
  "dtiltConversions",
  // Sheik / Falcon / Puff / ICs
  "needleHits",
  "fairChains",
  "kneeKills",
  "stompKnees",
  "upthrowKnees",
  "restKills",
  "restAttempts",
  "bairStrings",
  "longestBairString",
  "wobbles",
  "wobbleKills",
  // Everyone else
  "dsmashKills",
  "chargeShotKills",
  "missileCount",
  "upBKills",
  "dairKills",
  "thunderKills",
  "upSmashKills",
  "upairChains",
  "nairCombos",
  "shoryukenKills",
  "downSmashKills",
  "fireBallCount",
  "capeCount",
  "pillCount",
  "fairKills",
  "eggThrowCount",
  "stompKills",
  "sideBKills",
  "upTiltKills",
  "boomerangCount",
  "bombCount",
  "grabCombos",
  "fireArrowCount",
  "lightningKickKills",
  "dinsFireCount",
  "shadowBallCount",
  "confusionCount",
  "upThrowKills",
  "judgementCount",
  "judgementKills",
  "upAirKills",
  "baconCount",
  "pkFireCount",
  "backThrowKills",
  "flameCount",
  "koopaClaw",
  "inhaleCount",
  "dairCombos",
  "stoneKills",
  "giantPunchKills",
  "headbuttCount",
  "bairKills",
  "thunderJoltCount",
];
// Counters that read frames (offstage position, victim tech state): only saved highlights can show them.
const HIGHLIGHT_ONLY_STATS = ["shineSpikeKills", "dairSpikeKills", "techChaseKills"];
// Counters with nothing stored per moment: the UI shows a count and offers no clip.
const COUNT_ONLY_STATS = [
  "laserCount",
  "techChases",
  "techChaseGrabs",
  "gentlemanCount",
  "desyncs",
  "sopoKills",
  "nanaDeaths",
  "turnipPulls",
  "turnipHits",
  "stitchFaces",
  "floatAerials",
  "floatCancelAerials",
  "fairSpikeKills",
  "spikeKills",
];

const seq = (...ids: number[]): TechniqueMove[] =>
  ids.map((moveId, i) => ({ frame: 300 + i * 30, moveId, damage: 10 }));

describe("clip coverage for character move stats", () => {
  it("classifies every signature stat by where its clips come from", () => {
    for (const key of MOVE_LIST_STATS) expect([key, techniqueClipSource(key)]).toEqual([key, "moves"]);
    for (const key of HIGHLIGHT_ONLY_STATS) expect([key, techniqueClipSource(key)]).toEqual([key, "highlight"]);
    for (const key of COUNT_ONLY_STATS) expect([key, techniqueClipSource(key)]).toEqual([key, "none"]);
  });

  it("explains every stat in its own words instead of a generic line", () => {
    for (const key of [...MOVE_LIST_STATS, ...HIGHLIGHT_ONLY_STATS, ...COUNT_ONLY_STATS]) {
      expect([key, Boolean(TECHNIQUE_EXPLANATIONS[key])]).toEqual([key, true]);
    }
  });

  it("never cuts a clip for a stat the move list cannot establish", () => {
    const anything = seq(17, 21, 14, 53, 18);
    for (const key of [...HIGHLIGHT_ONLY_STATS, ...COUNT_ONLY_STATS, "kenComboKills", "notAStat", "constructor"]) {
      expect(hasTechniqueMatcher(key)).toBe(false);
      expect(techniqueActionRange(key, anything, true)).toBeNull();
    }
  });

  it("requires the stock for every kill stat", () => {
    for (const key of MOVE_LIST_STATS.filter((k) => k.endsWith("Kills"))) {
      // Sequences that satisfy each kill stat's hit pattern, with the stock not taken.
      for (const moves of [
        seq(55, 16),
        seq(17, 21, 17),
        seq(52, 52, 52, 52, 52, 52, 52, 52),
        seq(8),
        seq(10),
        seq(11),
        seq(12),
        seq(14),
        seq(15),
        seq(16),
        seq(17),
        seq(18),
        seq(19),
        seq(20),
        seq(21),
        seq(54),
        seq(55),
      ]) {
        expect([key, techniqueActionRange(key, moves, false)]).toEqual([key, null]);
      }
    }
  });

  it("matches final-hit kills on the last move only", () => {
    expect(techniqueActionRange("stompKills", seq(14, 17), true)).toEqual({ startFrame: 270, endFrame: 420 });
    expect(techniqueActionRange("stompKills", seq(17, 14), true)).toBeNull();
    expect(techniqueActionRange("fairKills", seq(17, 14), true)).toEqual({ startFrame: 270, endFrame: 420 });
    expect(techniqueActionRange("lightningKickKills", seq(13, 15), true)).not.toBeNull();
    expect(techniqueActionRange("lightningKickKills", seq(15, 13), true)).toBeNull();
    expect(techniqueActionRange("restKills", seq(16, 21), true)).not.toBeNull();
    expect(techniqueActionRange("upTiltKills", seq(8), true)).not.toBeNull();
    expect(techniqueActionRange("giantPunchKills", seq(18), true)).not.toBeNull();
    expect(techniqueActionRange("judgementKills", seq(19), true)).not.toBeNull();
    expect(techniqueActionRange("blazerKills", seq(20), true)).not.toBeNull();
  });

  it("tells Luigi's sweetspot up-B from the sourspot by damage, and refuses when damage is missing", () => {
    expect(techniqueActionRange("shoryukenKills", [{ frame: 500, moveId: 20, damage: 25 }], true)).not.toBeNull();
    expect(techniqueActionRange("shoryukenKills", [{ frame: 500, moveId: 20, damage: 1 }], true)).toBeNull();
    expect(techniqueActionRange("shoryukenKills", [{ frame: 500, moveId: 20 }], true)).toBeNull();
  });

  it("matches the same hit sequences the counters count", () => {
    // Up throw → up air: other hits may sit between; the kill stat needs the up air to finish the stock.
    expect(techniqueActionRange("upthrowUpairs", seq(55, 13, 16), false)).toEqual({ startFrame: 240, endFrame: 450 });
    expect(techniqueActionRange("upthrowUpairKills", seq(55, 16), true)).not.toBeNull();
    expect(techniqueActionRange("upthrowUpairKills", seq(55, 16, 15), true)).toBeNull();
    // Up throw → knee kill: up throw anywhere, knee takes the stock.
    expect(techniqueActionRange("upthrowKnees", seq(13, 55, 16, 14), true)).toEqual({ startFrame: 270, endFrame: 480 });
    expect(techniqueActionRange("upthrowKnees", seq(55, 14, 16), true)).toBeNull();
    // Shine → grab is inferred from the pummel or throw that follows the shine.
    expect(techniqueActionRange("shineGrabs", seq(21, 52), false)).not.toBeNull();
    expect(techniqueActionRange("shineGrabs", seq(21, 56), false)).not.toBeNull();
    expect(techniqueActionRange("shineGrabs", seq(21, 17, 56), false)).toBeNull();
    // Chain grab: two throws. Pummels are not throws.
    expect(techniqueActionRange("chainGrabs", seq(55, 55), false)).not.toBeNull();
    expect(techniqueActionRange("chainGrabs", seq(52, 52, 55), false)).toBeNull();
    // Strings need the hits in a row.
    expect(techniqueActionRange("fairChains", seq(14, 14, 14), false)).not.toBeNull();
    expect(techniqueActionRange("fairChains", seq(14, 14, 17, 14), false)).toBeNull();
    expect(techniqueActionRange("bairStrings", seq(13, 15, 15, 15, 15), false)).toEqual({
      startFrame: 270,
      endFrame: 510,
    });
    expect(techniqueActionRange("upairChains", seq(16, 16), false)).toBeNull();
    expect(techniqueActionRange("dairCombos", seq(17, 17, 17), false)).not.toBeNull();
    // Neutral air combos count hits anywhere in the combo.
    expect(techniqueActionRange("nairCombos", seq(13, 16, 13), false)).not.toBeNull();
    expect(techniqueActionRange("nairCombos", seq(13, 16), false)).toBeNull();
    // Openers.
    expect(techniqueActionRange("grabCombos", seq(52, 55, 16), false)).not.toBeNull();
    expect(techniqueActionRange("grabCombos", seq(16, 52, 55), false)).toBeNull();
    expect(techniqueActionRange("grabCombos", seq(55, 16), false)).toBeNull();
    expect(techniqueActionRange("dtiltConversions", seq(9, 14), false)).not.toBeNull();
    expect(techniqueActionRange("dtiltConversions", seq(9), false)).toBeNull();
    // Wobble: eight pummel records in one grab.
    expect(techniqueActionRange("wobbles", seq(52, 52, 52, 52, 52, 52, 52, 52), false)).not.toBeNull();
    expect(techniqueActionRange("wobbles", seq(52, 52, 52, 52, 52, 52, 52), false)).toBeNull();
    expect(techniqueActionRange("wobbleKills", seq(52, 52, 52, 52, 52, 52, 52, 52, 55), true)).not.toBeNull();
  });

  it("clips the back air string that set the game's longest, and only that length", () => {
    const moves = seq(15, 15, 13, 15, 15, 15);
    expect(techniqueActionRange("longestBairString", moves, false, { gameValue: 3 })).toEqual({
      startFrame: 330,
      endFrame: 540,
    });
    expect(techniqueActionRange("longestBairString", moves, false, { gameValue: 4 })).toBeNull();
    expect(techniqueActionRange("longestBairString", moves, false)).toBeNull();
    expect(techniqueActionRange("longestBairString", seq(15), false, { gameValue: 1 })).toBeNull();
  });

  it("clips a combo containing a connected special for hit-count stats", () => {
    expect(techniqueActionRange("needleHits", seq(18, 18, 14), false)).toEqual({ startFrame: 240, endFrame: 420 });
    expect(techniqueActionRange("needleHits", seq(14), false)).toBeNull();
    expect(techniqueActionRange("missileCount", seq(19), false)).not.toBeNull();
    expect(techniqueActionRange("eggThrowCount", seq(20), false)).not.toBeNull();
    expect(techniqueActionRange("bombCount", seq(21), false)).not.toBeNull();
    expect(techniqueActionRange("restAttempts", seq(16, 21), false)).not.toBeNull();
  });

  it("returns null for an empty hit list", () => {
    for (const key of MOVE_LIST_STATS) expect(techniqueActionRange(key, [], true, { gameValue: 0 })).toBeNull();
  });
});
