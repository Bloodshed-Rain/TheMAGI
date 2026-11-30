import { Frames, type ConversionType, type FramesType, type ItemUpdateType } from "@slippi/slippi-js/node";

import type { TurnipPullStats } from "./pipeline/types.js";

export const PEACH_CHARACTER_ID = 12;
export const TURNIP_TYPE_ID = 99;
export const STITCH_FACE_ID = 7;
// Runtime item type IDs (not the item-switch IDs). Verified against libmelee's
// item enum: Bob-omb 0x06, Mr. Saturn 0x07, Beam Sword 0x0C, Turnip 0x63.
// The old values (103/104/55) were wrong — 103 (0x67) is Peach's PARASOL and 55
// (0x37) is Falco's Laser, which is why the parasol/up-B fired phantom "Mr.
// Saturn" pulls.
export const PEACH_RARE_ITEMS: Record<number, string> = {
  6: "Bob-omb",
  7: "Mr. Saturn",
  12: "Beam Sword",
};

const TURNIP_FACE_NAMES: Record<number, string> = {
  0: "neutral",
  1: "smile",
  2: "wink",
  3: "surprised",
  4: "happy",
  5: "circle eyes",
  6: "carrot eyes",
  7: "stitch face",
};

const OBSERVED_ITEM_PREFIX = "observed-item";
/** slippi-js attack id for a thrown item's hit (its move table calls it "misc"). */
export const ITEM_THROW_MOVE_ID = 1;

/**
 * Item state while it is still in its owner's hand. Observed in the fixture
 * replays: every turnip is first seen in state 0 at the pull and leaves it
 * when thrown, and its recorded position does not move while held (it stays
 * where it was pulled). A held item's position therefore says nothing about
 * where the item is, and held items are never matched to a hit.
 */
const ITEM_HELD_STATE = 0;
/**
 * How close (stage units) a thrown item must be to the victim on the frame
 * its hit registers. The victim's position is the base of the character and
 * the item is frozen at the point of contact, so the gap is at most the
 * victim's own size: about 10 units in the fixture's turnip hit on Mewtwo.
 * 30 leaves room for the largest characters and still excludes anything
 * elsewhere on a stage that is well over 100 units wide.
 */
const ITEM_HIT_MAX_DISTANCE = 30;

export type PulledItemKind = "turnip" | "Mr. Saturn" | "Bob-omb" | "Beam Sword";

/** One hit dealt by a pulled item, tied to the item that dealt it. */
export interface ItemHitRecord {
  /** Settings-order slot (0/1) of the player whose item hit. */
  attackerSlot: 0 | 1;
  /** Frame the hit registered (the conversion move's frame). */
  frame: number;
  item: PulledItemKind;
  /** Turnip face name ("stitch face", "neutral", ...); null for other items. */
  face: string | null;
  /** What to call the hit: "stitch face turnip", "turnip", "Mr. Saturn", "Bob-omb", "Beam Sword". */
  label: string;
  damage: number;
  /** Victim percent just before the hit. */
  victimPercentBefore: number;
  /** This was the final hit of a conversion that took the stock. */
  tookStock: boolean;
}

function pulledItemLabel(
  typeId: number,
  turnipFace: number | null | undefined,
): Omit<ItemHitRecord, "attackerSlot" | "frame" | "damage" | "victimPercentBefore" | "tookStock"> | null {
  if (typeId === TURNIP_TYPE_ID) {
    const face = TURNIP_FACE_NAMES[turnipFace ?? 0] ?? `face ${turnipFace}`;
    return { item: "turnip", face, label: turnipFace === STITCH_FACE_ID ? "stitch face turnip" : "turnip" };
  }
  const rare = PEACH_RARE_ITEMS[typeId];
  if (rare) return { item: rare as PulledItemKind, face: null, label: rare };
  return null;
}

/**
 * Which pulled item dealt the item hit that registered on `hitFrame`.
 *
 * Evidence required: a turnip / Mr. Saturn / Bob-omb / Beam Sword owned by
 * the attacker, out of the hand, within ITEM_HIT_MAX_DISTANCE of the victim
 * on the hit frame or the frame either side of it. When two such items with
 * DIFFERENT labels qualify (two turnips in the air at once) the hit is left
 * unidentified rather than guessed.
 */
function identifyHittingItem(
  frames: FramesType,
  hitFrame: number,
  attackerIndex: number,
  victimIndex: number,
): ReturnType<typeof pulledItemLabel> {
  const nearest = new Map<number, { distance: number; label: NonNullable<ReturnType<typeof pulledItemLabel>> }>();
  for (let frame = hitFrame - 1; frame <= hitFrame + 1; frame++) {
    const data = frames[frame];
    const victim = data?.players[victimIndex]?.post;
    if (!data?.items || victim?.positionX == null || victim.positionY == null) continue;
    for (const item of data.items as ItemUpdateType[]) {
      if (item.owner !== attackerIndex || item.spawnId == null || item.typeId == null) continue;
      if (item.state == null || item.state === ITEM_HELD_STATE) continue;
      if (item.positionX == null || item.positionY == null) continue;
      const label = pulledItemLabel(item.typeId, item.turnipFace);
      if (!label) continue;
      const distance = Math.hypot(item.positionX - victim.positionX, item.positionY - victim.positionY);
      if (distance > ITEM_HIT_MAX_DISTANCE) continue;
      const seen = nearest.get(item.spawnId);
      if (!seen || distance < seen.distance) nearest.set(item.spawnId, { distance, label });
    }
  }
  const candidates = [...nearest.values()];
  if (candidates.length === 0) return null;
  const first = candidates[0]!.label;
  return candidates.every((c) => c.label.label === first.label) ? first : null;
}

/**
 * Every hit dealt by a pulled item, with the item identified from the replay's
 * item stream. Hits whose item cannot be established are left out — callers
 * fall back to saying an item hit without naming which.
 */
export function collectItemHits({
  frames,
  conversions,
  indexBySlot,
}: {
  frames: FramesType;
  conversions: ConversionType[];
  indexBySlot: [number, number];
}): ItemHitRecord[] {
  const hits: ItemHitRecord[] = [];
  for (const conversion of conversions) {
    const victimIndex = conversion.playerIndex;
    conversion.moves.forEach((move, i) => {
      if (move.moveId !== ITEM_THROW_MOVE_ID) return;
      const attackerSlot = indexBySlot[0] === move.playerIndex ? 0 : indexBySlot[1] === move.playerIndex ? 1 : null;
      if (attackerSlot == null) return;
      const item = identifyHittingItem(frames, move.frame, move.playerIndex, victimIndex);
      if (!item) return;
      const before = frames[move.frame - 1]?.players[victimIndex]?.post?.percent;
      const priorDamage = conversion.moves.slice(0, i).reduce((sum, m) => sum + m.damage, 0);
      hits.push({
        attackerSlot,
        frame: move.frame,
        ...item,
        damage: Math.round(move.damage * 100) / 100,
        victimPercentBefore: Math.round((before ?? conversion.startPercent + priorDamage) * 100) / 100,
        tookStock: conversion.didKill && i === conversion.moves.length - 1,
      });
    });
  }
  return hits.sort((a, b) => a.frame - b.frame);
}

function ratio(count: number, total: number): number {
  return total === 0 ? 0 : count / total;
}

export function itemInstanceKey(item: Pick<ItemUpdateType, "spawnId" | "instanceId" | "typeId">): string | null {
  if (item.spawnId != null) return `spawn:${item.spawnId}`;
  if (item.instanceId != null) return `instance:${item.typeId ?? "unknown"}:${item.instanceId}`;
  return null;
}

export function observeItemInstance(seenKeys: Set<string>, item: ItemUpdateType): string | null {
  const instanceKey = itemInstanceKey(item);
  if (!instanceKey) return null;

  const observedKey = `${OBSERVED_ITEM_PREFIX}:${instanceKey}`;
  if (seenKeys.has(observedKey)) return null;

  seenKeys.add(observedKey);
  return instanceKey;
}

export function markObservedItemInstances({
  frames,
  seenKeys,
  fromFrame,
  toFrame,
}: {
  frames: FramesType;
  seenKeys: Set<string>;
  fromFrame: number;
  toFrame: number;
}): void {
  for (let frame = fromFrame; frame <= toFrame; frame++) {
    const items = frames[frame]?.items;
    if (!items) continue;

    for (const item of items as ItemUpdateType[]) {
      const instanceKey = itemInstanceKey(item);
      if (instanceKey) {
        seenKeys.add(`${OBSERVED_ITEM_PREFIX}:${instanceKey}`);
      }
    }
  }
}

export function collectPeachTurnipPullStats({
  frames,
  playerIndex,
  myConversions,
  lastFrame,
}: {
  frames: FramesType;
  playerIndex: number;
  myConversions: ConversionType[];
  lastFrame: number;
}): TurnipPullStats | null {
  const seenSpawnIds = new Set<number>();
  const faceCounts = new Map<number, number>();
  const rareItemCounts = new Map<string, number>();
  let totalPulls = 0;
  let turnipsHit = 0;

  for (let frame = Frames.FIRST_PLAYABLE; frame <= lastFrame; frame++) {
    const items = frames[frame]?.items;
    if (!items) continue;

    for (const item of items) {
      const spawnId = item.spawnId;
      if (spawnId == null || seenSpawnIds.has(spawnId)) continue;
      seenSpawnIds.add(spawnId);

      if (item.owner !== playerIndex) continue;

      const typeId = item.typeId ?? -1;

      if (typeId === TURNIP_TYPE_ID) {
        totalPulls++;
        const face = item.turnipFace ?? 0;
        faceCounts.set(face, (faceCounts.get(face) ?? 0) + 1);
      } else if (PEACH_RARE_ITEMS[typeId]) {
        totalPulls++;
        const name = PEACH_RARE_ITEMS[typeId]!;
        rareItemCounts.set(name, (rareItemCounts.get(name) ?? 0) + 1);
      }
    }
  }

  for (const conversion of myConversions) {
    for (const move of conversion.moves) {
      if (move.moveId === ITEM_THROW_MOVE_ID) {
        turnipsHit++;
      }
    }
  }

  if (totalPulls === 0) return null;

  const faces = [...faceCounts.entries()]
    .map(([face, count]) => ({ face: TURNIP_FACE_NAMES[face] ?? `face ${face}`, count }))
    .sort((a, b) => b.count - a.count);

  const rareItems = [...rareItemCounts.entries()]
    .map(([item, count]) => ({ item, count }))
    .sort((a, b) => b.count - a.count);

  const turnipCount = [...faceCounts.values()].reduce((a, b) => a + b, 0);

  return {
    totalPulls,
    faces,
    turnipsHit,
    hitRate: turnipCount > 0 ? ratio(turnipsHit, turnipCount) : 0,
    rareItems,
  };
}
