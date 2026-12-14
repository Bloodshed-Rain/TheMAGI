import { isRoyCounterHit } from "./royCounter";
import { isKenCombo } from "./kenCombo";

export interface TechniqueMove {
  frame: number;
  moveId: number;
  /** Stored on every conversion move since the event tables shipped; absent on hand-built fixtures. */
  damage?: number;
}

export interface TechniqueClipRange {
  startFrame: number;
  endFrame: number;
}

export interface TechniqueClipOptions {
  /** The game's recorded value for this stat. Only max-type stats (longestBairString) read it. */
  gameValue?: number;
}

/** Frames shown before the first hit of the action and after its last. */
const LEAD_IN_FRAMES = 60;
const TAIL_FRAMES = 90;

// slippi-js move ids (lastAttackLanded). Mirrors the MOVE_* constants in
// pipeline/signatureStats.ts, which cannot be imported here because this
// module is also loaded by the renderer. tests/moveIds.test.ts verifies them.
const UTILT = 8;
const DTILT = 9;
const FSMASH = 10;
const USMASH = 11;
const DSMASH = 12;
const NAIR = 13;
const FAIR = 14;
const BAIR = 15;
const UAIR = 16;
const DAIR = 17;
const NEUTRAL_B = 18;
const SIDE_B = 19;
const UP_B = 20;
const DOWN_B = 21; // shine, rest, thunder, stone, counter, bombs
const PUMMEL = 52;
const FTHROW = 53;
const BTHROW = 54;
const UTHROW = 55;
const DTHROW = 56;

const THROWS: readonly number[] = [FTHROW, BTHROW, UTHROW, DTHROW];
const GRAB_FAMILY: readonly number[] = [PUMMEL, ...THROWS];

/** Luigi's Super Jump Punch sweetspot deals 25% fresh; the sourspot deals 1%. Same floor as signatureStats.ts. */
const LUIGI_SHORYUKEN_MIN_DAMAGE = 8;

/** Index span [first, last] of the hits that make up the action, or null when the list does not establish it. */
type Span = readonly [number, number];
type Matcher = (moves: readonly TechniqueMove[], didKill: boolean, options: TechniqueClipOptions) => Span | null;

const lastIndex = (moves: readonly TechniqueMove[]): number => moves.length - 1;

/** The whole stock-taking conversion's final hit was one of `ids`. */
function finalHitKill(ids: readonly number[], accept?: (last: TechniqueMove) => boolean): Matcher {
  return (moves, didKill) => {
    const last = moves[lastIndex(moves)];
    if (!didKill || !last || !ids.includes(last.moveId)) return null;
    if (accept && !accept(last)) return null;
    return [lastIndex(moves), lastIndex(moves)];
  };
}

/** `pattern` appears as consecutive hit records. */
function adjacent(pattern: readonly number[]): Matcher {
  return (moves) => {
    for (let start = 0; start + pattern.length <= moves.length; start++) {
      if (pattern.every((id, offset) => moves[start + offset]!.moveId === id)) {
        return [start, start + pattern.length - 1];
      }
    }
    return null;
  };
}

/** The first `a`, then any later `b` (other hits may sit between them). */
function ordered(a: number, b: number): Matcher {
  return (moves) => {
    const first = moves.findIndex((m) => m.moveId === a);
    if (first === -1) return null;
    for (let i = first + 1; i < moves.length; i++) if (moves[i]!.moveId === b) return [first, i];
    return null;
  };
}

/** At least `min` hits from `ids` anywhere in the conversion; spans the first to the last of them. */
function atLeast(ids: readonly number[], min: number): Matcher {
  return (moves) => {
    let first = -1;
    let last = -1;
    let count = 0;
    moves.forEach((m, i) => {
      if (!ids.includes(m.moveId)) return;
      if (first === -1) first = i;
      last = i;
      count++;
    });
    return count >= min ? [first, last] : null;
  };
}

/** Longest unbroken run of `id`. First such run wins a tie. */
function longestRun(moves: readonly TechniqueMove[], id: number): { span: Span; length: number } | null {
  let best: { span: Span; length: number } | null = null;
  let runStart = -1;
  for (let i = 0; i <= moves.length; i++) {
    if (i < moves.length && moves[i]!.moveId === id) {
      if (runStart === -1) runStart = i;
      continue;
    }
    if (runStart !== -1) {
      const length = i - runStart;
      if (!best || length > best.length) best = { span: [runStart, i - 1], length };
      runStart = -1;
    }
  }
  return best;
}

/** `min` or more consecutive hits of `id`. */
function run(id: number, min: number): Matcher {
  return (moves) => {
    const best = longestRun(moves, id);
    return best && best.length >= min ? best.span : null;
  };
}

/** The conversion opened with one of `ids` and reached `minHits` hits. */
function opensWith(ids: readonly number[], minHits: number): Matcher {
  return (moves) => (moves.length >= minHits && ids.includes(moves[0]!.moveId) ? [0, lastIndex(moves)] : null);
}

const killOnly =
  (matcher: Matcher): Matcher =>
  (moves, didKill, options) =>
    didKill ? matcher(moves, didKill, options) : null;

const hits = (id: number): Matcher => atLeast([id], 1);

/**
 * One matcher per stat the stored move list fully establishes. Each mirrors the
 * counter of the same name in pipeline/signatureStats.ts: change them together.
 *
 * Absent on purpose (their counters read frames or the item stream, which the
 * conversions table does not keep): shineSpikeKills, fairSpikeKills,
 * dairSpikeKills, spikeKills, techChases, techChaseKills, techChaseGrabs,
 * gentlemanCount, laserCount, desyncs, sopoKills, nanaDeaths, turnipPulls,
 * turnipHits, stitchFaces, floatAerials, floatCancelAerials. Some of those
 * still get example clips from saved highlights (TECHNIQUE_HIGHLIGHTS).
 */
const MATCHERS: Record<string, Matcher> = {
  // ── Hit sequences ──
  kenCombos: (moves, didKill) => (isKenCombo(moves, didKill) ? [moves.length - 3, lastIndex(moves)] : null),
  multiShineCombos: atLeast([DOWN_B], 2),
  waveshineToUpsmash: adjacent([DOWN_B, USMASH]),
  upthrowUpairs: ordered(UTHROW, UAIR),
  upthrowUpairKills: (moves, didKill) => {
    const span = ordered(UTHROW, UAIR)(moves, didKill, {});
    return span && didKill && moves[lastIndex(moves)]!.moveId === UAIR ? [span[0], lastIndex(moves)] : null;
  },
  drillShines: adjacent([DAIR, DOWN_B]),
  pillarCombos: adjacent([DAIR, DOWN_B, DAIR]),
  pillarKills: killOnly(adjacent([DAIR, DOWN_B, DAIR])),
  shineGrabs: (moves) => {
    for (let i = 0; i < moves.length - 1; i++) {
      if (moves[i]!.moveId === DOWN_B && GRAB_FAMILY.includes(moves[i + 1]!.moveId)) return [i, i + 1];
    }
    return null;
  },
  stompKnees: adjacent([DAIR, FAIR]),
  upthrowKnees: (moves, didKill) => {
    const uthrow = moves.findIndex((m) => m.moveId === UTHROW);
    return uthrow !== -1 && didKill && moves[lastIndex(moves)]!.moveId === FAIR ? [uthrow, lastIndex(moves)] : null;
  },
  chainGrabs: atLeast(THROWS, 2),
  grabCombos: opensWith(GRAB_FAMILY, 3),
  dtiltConversions: opensWith([DTILT], 2),
  wobbles: atLeast([PUMMEL], 8),
  wobbleKills: killOnly(atLeast([PUMMEL], 8)),
  fairChains: run(FAIR, 3),
  bairStrings: run(BAIR, 3),
  upairChains: run(UAIR, 3),
  dairCombos: run(DAIR, 3),
  nairCombos: atLeast([NAIR], 2),
  // A per-game maximum: the clip is the string that set it.
  longestBairString: (moves, _didKill, { gameValue }) => {
    const best = longestRun(moves, BAIR);
    return best && gameValue !== undefined && gameValue >= 2 && best.length === gameValue ? best.span : null;
  },
  restAttempts: hits(DOWN_B),

  // ── The final hit took the stock ──
  fsmashKills: finalHitKill([FSMASH]),
  dsmashKills: finalHitKill([DSMASH]),
  downSmashKills: finalHitKill([DSMASH]),
  upSmashKills: finalHitKill([USMASH]),
  upTiltKills: finalHitKill([UTILT]),
  kneeKills: finalHitKill([FAIR]),
  fairKills: finalHitKill([FAIR]),
  bairKills: finalHitKill([BAIR]),
  upAirKills: finalHitKill([UAIR]),
  dairKills: finalHitKill([DAIR]),
  stompKills: finalHitKill([DAIR]),
  lightningKickKills: finalHitKill([FAIR, BAIR]),
  chargeShotKills: finalHitKill([NEUTRAL_B]),
  giantPunchKills: finalHitKill([NEUTRAL_B]),
  sideBKills: finalHitKill([SIDE_B]),
  judgementKills: finalHitKill([SIDE_B]),
  upBKills: finalHitKill([UP_B]),
  blazerKills: finalHitKill([UP_B]),
  shoryukenKills: finalHitKill([UP_B], (last) => (last.damage ?? 0) >= LUIGI_SHORYUKEN_MIN_DAMAGE),
  restKills: finalHitKill([DOWN_B]),
  thunderKills: finalHitKill([DOWN_B]),
  stoneKills: finalHitKill([DOWN_B]),
  backThrowKills: finalHitKill([BTHROW]),
  upThrowKills: finalHitKill([UTHROW]),

  // ── Special moves that connected (the stat counts hits; a clip is one combo containing them) ──
  needleHits: hits(NEUTRAL_B),
  fireBallCount: hits(NEUTRAL_B),
  pillCount: hits(NEUTRAL_B),
  fireArrowCount: hits(NEUTRAL_B),
  shadowBallCount: hits(NEUTRAL_B),
  baconCount: hits(NEUTRAL_B),
  flameCount: hits(NEUTRAL_B),
  inhaleCount: hits(NEUTRAL_B),
  thunderJoltCount: hits(NEUTRAL_B),
  missileCount: hits(SIDE_B),
  capeCount: hits(SIDE_B),
  boomerangCount: hits(SIDE_B),
  dinsFireCount: hits(SIDE_B),
  confusionCount: hits(SIDE_B),
  judgementCount: hits(SIDE_B),
  pkFireCount: hits(SIDE_B),
  koopaClaw: hits(SIDE_B),
  headbuttCount: hits(SIDE_B),
  eggThrowCount: hits(UP_B),
  bombCount: hits(DOWN_B),
  counterCount: (moves) => {
    const index = moves.findIndex((m) => isRoyCounterHit(m));
    return index < 0 ? null : [index, index];
  },
};

/** True when a stored conversion's move list is enough to cut a clip for this stat. */
export function hasTechniqueMatcher(key: string): boolean {
  return Object.prototype.hasOwnProperty.call(MATCHERS, key);
}

/** Match only actions the stored move sequence can establish. */
export function techniqueActionFrames(
  key: string,
  moves: TechniqueMove[],
  didKill: boolean,
  options: TechniqueClipOptions = {},
): TechniqueClipRange | null {
  if (
    !Array.isArray(moves) ||
    moves.length === 0 ||
    moves.some((m) => !m || !Number.isFinite(m.frame) || !Number.isFinite(m.moveId))
  )
    return null;
  if (!hasTechniqueMatcher(key)) return null; // Includes the removed legacy kenComboKills category.
  // Every "…Kills" stat needs the conversion to have taken the stock, whatever its matcher says.
  if (key.endsWith("Kills") && !didKill) return null;
  const span = MATCHERS[key]!(moves, didKill, options);
  if (!span) return null;
  return {
    startFrame: moves[span[0]]!.frame,
    endFrame: moves[span[1]]!.frame,
  };
}

export function techniqueActionRange(
  key: string,
  moves: TechniqueMove[],
  didKill: boolean,
  options: TechniqueClipOptions = {},
): TechniqueClipRange | null {
  const frames = techniqueActionFrames(key, moves, didKill, options);
  if (!frames) return null;
  return {
    startFrame: Math.max(0, frames.startFrame - LEAD_IN_FRAMES),
    endFrame: frames.endFrame + TAIL_FRAMES,
  };
}
