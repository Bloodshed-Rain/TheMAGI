import { hasTechniqueMatcher } from "./techniqueClips";

/**
 * Saved highlights are examples, not a reconstruction of every counted event.
 * A type is listed only when its detector in pipeline/highlights.ts applies the
 * same rule as the stat, or a stricter one, so every example is a true instance.
 * They are the only clip source for stats whose counters read frames (the
 * spikes, tech-chase kills) and the fallback for games imported before the
 * conversions table existed.
 */
export const TECHNIQUE_HIGHLIGHTS: Record<string, string[]> = {
  counterCount: ["roy-counter"],
  kenCombos: ["ken-combo"],
  waveshineToUpsmash: ["waveshine-upsmash"],
  upthrowUpairs: ["upthrow-upair"],
  upthrowUpairKills: ["upthrow-upair"],
  shineSpikeKills: ["shine-spike"],
  pillarCombos: ["pillar-combo"],
  pillarKills: ["pillar-combo"],
  stompKnees: ["stomp-knee"],
  dairSpikeKills: ["spike-kill"],
  techChaseKills: ["tech-chase-kill"],
  restKills: ["rest-kill"],
  stompKills: ["ganon-stomp"],
  sideBKills: ["gerudo-kill"],
  shoryukenKills: ["shoryuken"],
  backThrowKills: ["backthrow-kill"],
  judgementKills: ["judgement-kill"],
  wobbles: ["wobble"],
  dsmashKills: ["dsmash-kill"],
};

/**
 * Where a stat's clips come from: "moves" when the stored hit list establishes
 * every instance, "highlight" when only saved highlights can show examples, and
 * "none" when the stat is a count the app cannot place on a timeline (lasers
 * fired, gentlemen, float aerials…). The UI must not offer clips for "none".
 */
export type TechniqueClipSource = "moves" | "highlight" | "none";
export function techniqueClipSource(key: string): TechniqueClipSource {
  if (hasTechniqueMatcher(key)) return "moves";
  return TECHNIQUE_HIGHLIGHTS[key]?.length ? "highlight" : "none";
}
export interface CharacterTechniqueExample {
  gameId: number;
  replayPath: string;
  replayAvailable: boolean;
  opponentTag: string;
  opponentCharacter: string;
  playedAt: string | null;
  count: number;
  moments: Array<{ id: number; startFrame: number; timestamp: string; endFrame: number }>;
}
export function validateTechniqueKey(key: unknown): string {
  if (key === "kenComboKills")
    throw new Error("Ken Combo is a single stat: FAIR → FAIR → DAIR with the final DAIR taking the stock.");
  if (typeof key !== "string" || !/^[a-zA-Z][a-zA-Z0-9]{0,79}$/.test(key))
    throw new Error("Choose a valid character stat.");
  return key;
}
export const TECHNIQUE_EXPLANATIONS: Record<string, string> = {
  kenCombos: "FAIR → FAIR → DAIR. The final down air must take the stock.",
  multiShineCombos: "Combos with at least two shine hits. This count does not confirm a wavedash between shines.",
  waveshineToUpsmash:
    "A shine immediately followed by an up smash hit in the same combo. The detector does not confirm the wavedash input.",
  upthrowUpairs: "An up throw followed by an up air hit in the same combo.",
  upthrowUpairKills: "Up throw → up air combos where the up air took the stock.",
  drillShines: "A down air immediately followed by a shine hit.",
  shineSpikeKills:
    "A shine that was the final hit, landed with the opponent offstage, and did not send them off the top.",
  laserCount: "Lasers fired, counted from the replay's projectile records.",
  pillarCombos: "Falco’s down air → shine → down air sequence.",
  pillarKills: "Pillar combos that took a stock.",
  shineGrabs: "A shine immediately followed by a pummel or throw, which is how a connected grab shows up in the data.",
  chainGrabs: "Two or more throws recorded in the same combo. Pummels do not count as throws.",
  fsmashKills: "Forward smash kills. Replay data does not distinguish tipper from sourspot hits.",
  techChases: "Combos with a down or forward throw, three or more hits, and the opponent in a knockdown or tech state.",
  techChaseKills: "Tech chases that took a stock.",
  techChaseGrabs: "Grabs that connected within 20 frames of the opponent being in a knockdown or tech state.",
  stompKnees: "A stomp (down air) immediately followed by a knee (forward air) hit.",
  upthrowKnees: "Combos with an up throw where the knee took the stock.",
  kneeKills: "Combos whose final hit was a forward air that took the stock.",
  gentlemanCount: "Third jabs performed (the gentleman).",
  restKills: "Rests that were the final hit and took the stock.",
  restAttempts: "Combos in which rest connected.",
  wobbles: "Combos with eight or more pummel records in one conversion. A wobble is unverified.",
  desyncs: "Stretches where Nana attacked while Popo was not in the same attack. Heuristic.",
  floatAerials: "Aerials started while floating.",
  floatCancelAerials: "Float aerials that landed before the animation ended (float cancels).",
  shoryukenKills: "Up-B kills where the hit dealt sweetspot damage.",
  fairSpikeKills: "Forward air kills that landed with the opponent offstage and sent them off the bottom.",
  dairSpikeKills: "Down air kills that landed with the opponent offstage and sent them off the bottom.",
  spikeKills: "Forward air kills that landed with the opponent offstage and sent them off the bottom.",
  lightningKickKills: "Forward or back air kills. Sweetspot is not distinguished.",

  // Hit strings
  fairChains: "Combos with three or more forward airs in a row.",
  bairStrings: "Combos with three or more back airs in a row.",
  longestBairString: "The most back airs you connected in a row in one combo.",
  upairChains: "Combos with three or more up airs in a row.",
  dairCombos: "Combos with three or more down airs in a row.",
  nairCombos: "Combos with two or more neutral air hits.",
  grabCombos: "Combos that opened with a pummel or throw and reached three or more hits.",
  dtiltConversions: "Combos that opened with a down tilt and landed at least one more hit.",
  wobbleKills: "Grabs with eight or more pummel records that took the stock.",

  // The final hit took the stock
  dsmashKills: "Combos whose final hit was a down smash that took the stock.",
  downSmashKills: "Combos whose final hit was a down smash that took the stock.",
  upSmashKills: "Combos whose final hit was an up smash that took the stock.",
  upTiltKills: "Combos whose final hit was an up tilt that took the stock.",
  fairKills: "Combos whose final hit was a forward air that took the stock.",
  bairKills: "Combos whose final hit was a back air that took the stock.",
  upAirKills: "Combos whose final hit was an up air that took the stock.",
  dairKills: "Combos whose final hit was a down air that took the stock.",
  stompKills: "Combos whose final hit was a down air that took the stock.",
  upBKills: "Combos whose final hit was up special and took the stock.",
  blazerKills: "Combos whose final hit was Blazer (up special) and took the stock.",
  sideBKills: "Combos whose final hit was Gerudo Dragon (side special) and took the stock.",
  judgementKills: "Combos whose final hit was Judgement (side special) and took the stock.",
  thunderKills: "Combos whose final hit was Thunder (down special) and took the stock.",
  stoneKills: "Combos whose final hit was Stone (down special) and took the stock.",
  chargeShotKills: "Combos whose final hit was neutral special and took the stock. Charge level is not recorded.",
  giantPunchKills: "Combos whose final hit was neutral special and took the stock. Charge level is not recorded.",
  backThrowKills: "Combos whose final hit was a back throw that took the stock.",
  upThrowKills: "Combos whose final hit was an up throw that took the stock.",

  // Special moves: hits that connected. A special that missed leaves no record.
  needleHits: "Needles that connected. Needles that missed leave no record.",
  fireBallCount: "Fireballs that connected (neutral special hits).",
  pillCount: "Pills that connected (neutral special hits).",
  fireArrowCount: "Fire arrows that connected (neutral special hits).",
  shadowBallCount: "Shadow Balls that connected (neutral special hits). Charge level is not recorded.",
  baconCount: "Chef hits that connected (neutral special hits).",
  flameCount: "Flame Breath hits that connected. Each hit of the stream counts.",
  inhaleCount: "Inhale hits that connected (neutral special hits).",
  thunderJoltCount: "Thunder Jolts that connected (neutral special hits).",
  missileCount: "Missiles that connected (side special hits). Homing and super missiles are not distinguished.",
  capeCount: "Cape hits that connected (side special hits).",
  boomerangCount: "Boomerang hits that connected (side special hits).",
  dinsFireCount: "Din's Fire hits that connected (side special hits).",
  confusionCount: "Confusion hits that connected (side special hits).",
  judgementCount: "Judgement hits that connected (side special hits). The number rolled is not recorded.",
  pkFireCount: "PK Fire hits that connected (side special hits).",
  koopaClaw: "Koopa Klaw hits that connected (side special hits).",
  headbuttCount: "Headbutts that connected (side special hits).",
  eggThrowCount: "Egg Throw hits that connected (up special hits).",
  bombCount: "Hits the replay attributes to down special (bombs).",
  counterCount: "Counter hits that connected (down special hits).",

  // Ice Climbers and Peach: read from frames and the item stream
  sopoKills: "Stocks taken while Nana was dead.",
  nanaDeaths: "Stocks Nana lost.",
  turnipPulls: "Turnips pulled, counted from the replay's item records.",
  turnipHits: "Turnips that hit the opponent.",
  stitchFaces: "Stitch-face turnips pulled.",
};
