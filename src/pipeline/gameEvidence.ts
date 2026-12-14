// ── Per-moment evidence for the game/set coaching prompt ──────────────
//
// The measured sections in prompt.ts give the model counts. Counts alone
// produce thin coaching: the model cannot say WHICH moments a finding is
// about, what each one cost, or what actually opened the player up. This
// module turns the same per-instance records into lines that carry a
// timestamp, the situation, and the measured cost — nothing here is a new
// detector. Every line restates a record from frameEvents.ts in plain words.

import type { ConversionRecord, GameFrameEvents, HabitInstance, PlayerSlot } from "./frameEvents.js";
import { moveIdToName, getMoveName, frameToTimestamp } from "./helpers.js";
import { ITEM_THROW_MOVE_ID } from "../peachItems.js";

/** Most per-moment lines printed for one player in one list. */
const INSTANCE_CAP = 6;
/** A stock that ended within this many frames after an offstage span closed is that span's death. */
const LOST_RECOVERY_STOCK_MATCH_FRAMES = 30;
/** In a set, an opening is listed only when it did at least this much or took a stock. */
const SET_OPENING_MIN_DAMAGE = 20;

const OPENING_TYPE_TEXT: Record<string, string> = {
  "neutral-win": "won neutral",
  // slippi-js: this conversion began before the opponent's own conversion on
  // the attacker had ended.
  "counter-attack": "hit back while the opponent's own punish was still going",
  // slippi-js: both players' conversions began on the same frame.
  trade: "trade",
};

const HABIT_SITUATION_TEXT: Record<string, string> = {
  ledge: "ledge options",
  knockdown: "knockdown options",
  oos: "out-of-shield options",
};

/**
 * The name of one hit. Item hits are named by the item that dealt them when
 * the item stream establishes it ("stitch face turnip"); a Peach item hit that
 * could not be tied to one item says so instead of naming a guess. Everything
 * else uses the shared move table.
 */
export function hitLabel(
  frameEvents: Pick<GameFrameEvents, "itemHits">,
  attackerSlot: PlayerSlot,
  move: { frame: number; moveId: number },
  attackerCharacter?: string,
): string {
  if (move.moveId === ITEM_THROW_MOVE_ID) {
    const hit = frameEvents.itemHits.find((h) => h.attackerSlot === attackerSlot && h.frame === move.frame);
    if (hit) return hit.label;
    if (attackerCharacter === "Peach") return "thrown item (which one was not identified)";
  }
  return moveIdToName[move.moveId] ?? getMoveName(move.moveId);
}

/** "dsmash, dsmash, dsmash, fair" → "dsmash x3, fair" — order kept, repeats folded. */
function foldRepeats(names: string[]): string {
  const out: { name: string; n: number }[] = [];
  for (const name of names) {
    const last = out[out.length - 1];
    if (last && last.name === name) last.n++;
    else out.push({ name, n: 1 });
  }
  return out.map((e) => (e.n > 1 ? `${e.name} x${e.n}` : e.name)).join(", ");
}

export function conversionHitLabel(moves: readonly { hitCount?: number }[]): string {
  if (moves.some((m) => m.hitCount == null)) return `${moves.length} recorded move${moves.length === 1 ? "" : "s"}`;
  const count = moves.reduce((sum, m) => sum + m.hitCount!, 0);
  return `${count} hit${count === 1 ? "" : "s"}`;
}

function hitNames(
  frameEvents: GameFrameEvents,
  conversion: ConversionRecord,
  characterBySlot: [string, string],
): string[] {
  return conversion.moves.map((m) =>
    hitLabel(frameEvents, conversion.attackerSlot, m, characterBySlot[conversion.attackerSlot]),
  );
}

/**
 * Every opening of the game in order: who landed the first hit, how slippi-js
 * classified it, the victim's percent, and what followed. This is the record
 * of what actually opened each player up and what each opening was worth.
 * `notableOnly` (used for sets) keeps openings that did SET_OPENING_MIN_DAMAGE
 * or took a stock.
 */
export function formatOpeningLog(
  frameEvents: GameFrameEvents,
  tagBySlot: [string, string],
  characterBySlot: [string, string],
  notableOnly: boolean,
): string[] {
  const lines: string[] = [];
  const conversions = [...frameEvents.conversions]
    .filter((c) => c.moves.length > 0)
    .sort((a, b) => a.startFrame - b.startFrame);
  for (const c of conversions) {
    if (notableOnly && !c.didKill && c.damage < SET_OPENING_MIN_DAMAGE) continue;
    const names = hitNames(frameEvents, c, characterBySlot);
    const how = OPENING_TYPE_TEXT[c.openingType];
    const hits = `${conversionHitLabel(c.moves)} for ${Math.round(c.damage)}%`;
    const stock = c.didKill ? ` and took the stock at ${Math.round(c.endPercent)}%` : "";
    lines.push(
      `[${frameToTimestamp(c.startFrame)}] ${tagBySlot[c.attackerSlot]} opened with ${names[0]}${how ? ` (${how})` : ""}, opponent at ${Math.round(c.startPercent)}% — ${hits}${stock}: ${foldRepeats(names)}`,
    );
  }
  return lines;
}

/**
 * What each player's openings started with, counted by the code so the model
 * does not have to: per first hit, how many openings, the average damage that
 * followed, and how many took a stock. Always covers every opening, including
 * the ones a set's log leaves out.
 */
export function formatOpenerSummary(
  frameEvents: GameFrameEvents,
  tagBySlot: [string, string],
  characterBySlot: [string, string],
): string[] {
  const lines: string[] = [];
  for (const slot of [0, 1] as PlayerSlot[]) {
    const mine = frameEvents.conversions.filter((c) => c.attackerSlot === slot && c.moves.length > 0);
    if (mine.length === 0) continue;
    const byOpener = new Map<string, { n: number; damage: number; stocks: number }>();
    for (const c of mine) {
      const name = hitLabel(frameEvents, slot, c.moves[0]!, characterBySlot[slot]);
      const e = byOpener.get(name) ?? { n: 0, damage: 0, stocks: 0 };
      e.n++;
      e.damage += c.damage;
      if (c.didKill) e.stocks++;
      byOpener.set(name, e);
    }
    const parts = [...byOpener.entries()]
      .sort((a, b) => b[1].n - a[1].n || b[1].damage - a[1].damage)
      .map(([name, e]) => {
        const avg = Math.round(e.damage / e.n);
        const stocks = e.stocks > 0 ? `, ${e.stocks} took a stock` : "";
        return `${name} ${e.n} (${e.n > 1 ? "average " : ""}${avg}%${stocks})`;
      });
    lines.push(
      `${tagBySlot[slot]}'s ${mine.length} opening${mine.length === 1 ? "" : "s"} started with: ${parts.join(", ")}`,
    );
  }
  return lines;
}

/** One punished option as a moment: when, at what percent, under what conditions, and what it cost. */
function punishedOptionMoment(h: HabitInstance): string {
  const conditions = [h.cornered ? "cornered" : null, h.pressured ? "opponent close" : null].filter(Boolean);
  const cost =
    h.punishDamage == null
      ? ""
      : h.punishTookStock
        ? ` — took ${h.punishDamage}% and lost the stock`
        : ` — took ${h.punishDamage}%`;
  return `[${frameToTimestamp(h.frame)}] ${h.option} at ${Math.round(h.percent)}%${conditions.length > 0 ? `, ${conditions.join(", ")}` : ""}${cost}`;
}

/**
 * The punished ledge / knockdown / out-of-shield options as moments, with the
 * total they cost per situation. Cost = the player's percent when the
 * opponent's punish ended minus their percent when the situation began.
 */
export function formatPunishedOptionMoments(frameEvents: GameFrameEvents, tagBySlot: [string, string]): string[] {
  const lines: string[] = [];
  for (const slot of [0, 1] as PlayerSlot[]) {
    for (const situation of ["ledge", "knockdown", "oos"]) {
      const punished = frameEvents.habits.filter(
        (h) => h.playerSlot === slot && h.situation === situation && h.punished,
      );
      if (punished.length === 0) continue;
      const costed = punished.filter((h) => h.punishDamage != null);
      const totalDamage = costed.reduce((sum, h) => sum + (h.punishDamage ?? 0), 0);
      const stocks = costed.filter((h) => h.punishTookStock).length;
      const total =
        costed.length > 0 && punished.length > 1
          ? ` — ${totalDamage}% taken${stocks > 0 ? ` and ${stocks} stock${stocks === 1 ? "" : "s"} lost` : ""} across ${costed.length === punished.length ? "them" : `the ${costed.length} with a measured cost`}`
          : "";
      const shown = punished.slice(0, INSTANCE_CAP).map(punishedOptionMoment);
      const more = punished.length > shown.length ? `; and ${punished.length - shown.length} more` : "";
      lines.push(
        `${tagBySlot[slot]}'s ${HABIT_SITUATION_TEXT[situation]} that got punished (${punished.length})${total}: ${shown.join("; ")}${more}`,
      );
    }
  }
  return lines;
}

/**
 * Chances to hit back after blocking that were not punished, as moments: the
 * move blocked, how many frames earlier the defender could act, and what they
 * did instead. Same definition as the shield section's count.
 */
export function formatUnpunishedBlockMoments(frameEvents: GameFrameEvents, tagBySlot: [string, string]): string[] {
  const lines: string[] = [];
  for (const slot of [0, 1] as PlayerSlot[]) {
    const missed = frameEvents.shieldBlocks.filter(
      (b) => b.defenderSlot === slot && b.stringFinal && b.grade === "punish-missed" && b.frameGap != null,
    );
    if (missed.length === 0) continue;
    const shown = missed
      .slice(0, INSTANCE_CAP)
      .map(
        (b) =>
          `[${frameToTimestamp(b.blockFrame)}] blocked ${b.attackLabel}, could act ${b.frameGap} frames first${b.choice ? `, chose: ${b.choice}` : ""}`,
      );
    const more = missed.length > shown.length ? `; and ${missed.length - shown.length} more` : "";
    lines.push(`${tagBySlot[slot]} did not punish after blocking: ${shown.join("; ")}${more}`);
  }
  return lines;
}

/**
 * The opponent's missed attacks that went unpunished, as moments. Same
 * definition as the missed-attack section's count.
 */
export function formatUnpunishedMissMoments(frameEvents: GameFrameEvents, tagBySlot: [string, string]): string[] {
  const lines: string[] = [];
  for (const slot of [0, 1] as PlayerSlot[]) {
    const ignored = frameEvents.whiffs.filter((w) => w.whifferSlot !== slot && w.opportunity && !w.punished);
    if (ignored.length === 0) continue;
    const shown = ignored.slice(0, INSTANCE_CAP).map((w) => `[${frameToTimestamp(w.startFrame)}] ${w.attackLabel}`);
    const more = ignored.length > shown.length ? `; and ${ignored.length - shown.length} more` : "";
    lines.push(`${tagBySlot[slot]} did not punish these misses by the opponent: ${shown.join("; ")}${more}`);
  }
  return lines;
}

const EDGEGUARD_DEPTH_TEXT: Record<string, string> = {
  onstage: "stayed on stage",
  ledge: "went to the ledge",
  shallow: "went just offstage",
  deep: "went deep offstage",
};

/**
 * Each recovery that failed, as a moment. A stock lost straight off a kill hit
 * also closes an offstage span, and that is a kill, not a failed recovery — it
 * belongs to the Measured DI block. A span is listed here only when the player
 * was hit while recovering, or the death it ended in has no graded final hit
 * (measuredDI's "didn't make it back" and "no opponent hit" verdicts).
 */
export function formatLostRecoveryMoments(frameEvents: GameFrameEvents, tagBySlot: [string, string]): string[] {
  const lines: string[] = [];
  for (const slot of [0, 1] as PlayerSlot[]) {
    const lost = frameEvents.recoverySpans.filter((r) => {
      if (r.playerSlot !== slot || r.landing !== "death") return false;
      if (r.hitDuringRecovery) return true;
      const stock = frameEvents.stocks.find(
        (s) =>
          s.victimSlot === slot &&
          s.died &&
          s.endFrame != null &&
          s.endFrame >= r.startFrame &&
          s.endFrame <= r.endFrame + LOST_RECOVERY_STOCK_MATCH_FRAMES,
      );
      return stock?.verdict === "FAILED_RECOVERY" || stock?.verdict === "SD";
    });
    if (lost.length === 0) continue;
    const edgeguarder = tagBySlot[slot === 0 ? 1 : 0];
    const shown = lost.slice(0, INSTANCE_CAP).map((r) => {
      const parts = [
        r.route ? `coming back ${r.route}` : "never got back to the ledge line",
        r.djFrame == null
          ? "double jump not used"
          : r.djEarly
            ? "double jump used in the first fifth of the recovery"
            : "double jump used later in the recovery",
        r.hitDuringRecovery ? "hit during the recovery" : "not hit during the recovery",
        `${edgeguarder} ${EDGEGUARD_DEPTH_TEXT[r.edgeguarderDepth] ?? r.edgeguarderDepth}`,
      ];
      return `[${frameToTimestamp(r.startFrame)}] ${parts.join(", ")}`;
    });
    const more = lost.length > shown.length ? `; and ${lost.length - shown.length} more` : "";
    lines.push(`${tagBySlot[slot]} recoveries that failed: ${shown.join("; ")}${more}`);
  }
  return lines;
}

/** Hits dealt by pulled items, named by the item (Peach's turnips and rare pulls). */
export function formatItemHits(frameEvents: GameFrameEvents, tagBySlot: [string, string]): string[] {
  const lines: string[] = [];
  for (const slot of [0, 1] as PlayerSlot[]) {
    const hits = frameEvents.itemHits.filter((h) => h.attackerSlot === slot);
    if (hits.length === 0) continue;
    const parts = hits.map(
      (h) =>
        `[${frameToTimestamp(h.frame)}] ${h.label}${h.face && h.label === "turnip" ? ` (${h.face})` : ""} hit for ${Math.round(h.damage)}% with the opponent at ${Math.round(h.victimPercentBefore)}%${h.tookStock ? " and took the stock" : ""}`,
    );
    lines.push(`${tagBySlot[slot]} item hits: ${parts.join("; ")}`);
  }
  return lines;
}
