// Which pulled item dealt a hit. Every thrown item shares one attack id, so a
// stock taken with a stitch face turnip used to read "misc" everywhere. The
// item is identified from the replay's item stream, and only when that stream
// establishes it: a guess is never named.

import { describe, it, expect } from "vitest";
import path from "path";
import type { ConversionType, FramesType } from "@slippi/slippi-js/node";
import { collectItemHits, ITEM_THROW_MOVE_ID, STITCH_FACE_ID, TURNIP_TYPE_ID } from "../src/peachItems";
import { processGame } from "../src/pipeline";
import { hitLabel } from "../src/pipeline/gameEvidence";

const PEACH = 0;
const VICTIM = 1;
const HIT_FRAME = 500;

interface TestItem {
  spawnId: number;
  typeId?: number;
  turnipFace?: number;
  owner?: number;
  state?: number;
  x: number;
  y: number;
}

/** Frames around one hit: the victim stands at (0, 0); items are wherever the test puts them. */
function framesWith(items: TestItem[], victimPercentBefore = 80): FramesType {
  const frames: Record<number, unknown> = {};
  for (let frame = HIT_FRAME - 2; frame <= HIT_FRAME + 2; frame++) {
    frames[frame] = {
      frame,
      players: {
        [PEACH]: { post: { positionX: -40, positionY: 0, percent: 0 } },
        [VICTIM]: {
          post: {
            positionX: 0,
            positionY: 0,
            percent: frame < HIT_FRAME ? victimPercentBefore : victimPercentBefore + 34,
          },
        },
      },
      items: items.map((item) => ({
        frame,
        spawnId: item.spawnId,
        typeId: item.typeId ?? TURNIP_TYPE_ID,
        turnipFace: item.turnipFace ?? 0,
        owner: item.owner ?? PEACH,
        state: item.state ?? 2,
        positionX: item.x,
        positionY: item.y,
      })),
    };
  }
  return frames as unknown as FramesType;
}

function conversion(overrides: Partial<ConversionType> & { moveIds?: number[] } = {}): ConversionType {
  const moveIds = overrides.moveIds ?? [ITEM_THROW_MOVE_ID];
  return {
    playerIndex: VICTIM,
    opponentIndex: PEACH,
    startFrame: HIT_FRAME - (moveIds.length - 1) * 20,
    endFrame: HIT_FRAME + 60,
    startPercent: 80 - (moveIds.length - 1) * 10,
    currentPercent: 114,
    endPercent: 114,
    moves: moveIds.map((moveId, i) => ({
      playerIndex: PEACH,
      frame: HIT_FRAME - (moveIds.length - 1 - i) * 20,
      moveId,
      hitCount: 1,
      damage: i === moveIds.length - 1 ? 34 : 10,
    })),
    didKill: true,
    openingType: "neutral-win",
    ...overrides,
  } as ConversionType;
}

const collect = (frames: FramesType, conversions: ConversionType[]) =>
  collectItemHits({ frames, conversions, indexBySlot: [PEACH, VICTIM] });

describe("collectItemHits", () => {
  it("POSITIVE: a thrown stitch face turnip beside the victim on the hit frame is named, and credited with the stock", () => {
    const frames = framesWith([{ spawnId: 8, turnipFace: STITCH_FACE_ID, x: 6, y: 9 }]);
    expect(collect(frames, [conversion({ moveIds: [15, ITEM_THROW_MOVE_ID] })])).toEqual([
      {
        attackerSlot: 0,
        frame: HIT_FRAME,
        item: "turnip",
        face: "stitch face",
        label: "stitch face turnip",
        damage: 34,
        victimPercentBefore: 80,
        tookStock: true,
      },
    ]);
  });

  it("POSITIVE: an ordinary turnip is a turnip, with its face kept", () => {
    const [hit] = collect(framesWith([{ spawnId: 3, turnipFace: 4, x: -5, y: 12 }]), [conversion()]);
    expect(hit).toMatchObject({ label: "turnip", item: "turnip", face: "happy" });
  });

  it("POSITIVE: rare pulls are named by item", () => {
    const [hit] = collect(framesWith([{ spawnId: 3, typeId: 6, x: 4, y: 4 }]), [conversion()]);
    expect(hit).toMatchObject({ label: "Bob-omb", item: "Bob-omb", face: null });
  });

  it("NEGATIVE: the stock is not credited when the item hit was not the last hit, or the conversion did not kill", () => {
    const frames = framesWith([{ spawnId: 8, turnipFace: STITCH_FACE_ID, x: 6, y: 9 }]);
    expect(collect(frames, [conversion({ didKill: false })])[0]!.tookStock).toBe(false);
    const followedUp = conversion();
    followedUp.moves.push({ playerIndex: PEACH, frame: HIT_FRAME + 30, moveId: 15, hitCount: 1, damage: 12 });
    expect(collect(frames, [followedUp])[0]!.tookStock).toBe(false);
  });

  it("NEGATIVE: an item still in the hand is never matched, however close its stale position is", () => {
    const frames = framesWith([{ spawnId: 8, turnipFace: STITCH_FACE_ID, state: 0, x: 2, y: 2 }]);
    expect(collect(frames, [conversion()])).toEqual([]);
  });

  it("NEGATIVE: an item elsewhere on the stage is not the one that hit", () => {
    const frames = framesWith([{ spawnId: 8, turnipFace: STITCH_FACE_ID, x: 60, y: 5 }]);
    expect(collect(frames, [conversion()])).toEqual([]);
  });

  it("NEGATIVE: two different items in range leave the hit unidentified instead of picking one", () => {
    const frames = framesWith([
      { spawnId: 8, turnipFace: STITCH_FACE_ID, x: 6, y: 9 },
      { spawnId: 9, turnipFace: 0, x: -4, y: 6 },
    ]);
    expect(collect(frames, [conversion()])).toEqual([]);
  });

  it("POSITIVE: two items of the same kind in range are still that kind", () => {
    const frames = framesWith([
      { spawnId: 8, turnipFace: 0, x: 6, y: 9 },
      { spawnId: 9, turnipFace: 2, x: -4, y: 6 },
    ]);
    expect(collect(frames, [conversion()])[0]).toMatchObject({ label: "turnip" });
  });

  it("NEGATIVE: an item owned by the other player, or of an unknown type, is not matched", () => {
    expect(
      collect(framesWith([{ spawnId: 8, turnipFace: STITCH_FACE_ID, owner: VICTIM, x: 3, y: 3 }]), [conversion()]),
    ).toEqual([]);
    expect(collect(framesWith([{ spawnId: 8, typeId: 210, x: 3, y: 3 }]), [conversion()])).toEqual([]);
  });

  it("NEGATIVE: a hit by an ordinary move is not an item hit even with a turnip beside the victim", () => {
    const frames = framesWith([{ spawnId: 8, turnipFace: STITCH_FACE_ID, x: 6, y: 9 }]);
    expect(collect(frames, [conversion({ moveIds: [15] })])).toEqual([]);
  });
});

describe("item hits in a real replay", () => {
  const result = processGame(path.resolve(__dirname, "fixtures", "game1.slp"), 1);

  it("POSITIVE: the fixture's one thrown-item hit is tied to the neutral-face turnip that dealt it", () => {
    expect(result.frameEvents.itemHits).toEqual([
      {
        attackerSlot: 0,
        frame: 1648,
        item: "turnip",
        face: "neutral",
        label: "turnip",
        damage: 6.28,
        victimPercentBefore: 95.71,
        tookStock: false,
      },
    ]);
  });

  it("NEGATIVE: the stitch face that was pulled and thrown in that game but never hit is not credited with a hit", () => {
    const peach = result.gameSummary.players[0];
    expect(peach.turnipPulls?.faces).toContainEqual({ face: "stitch face", count: 1 });
    expect(result.frameEvents.itemHits.some((h) => h.face === "stitch face")).toBe(false);
  });

  it("POSITIVE: the turnip is named in the punish it was part of, where it used to read misc", () => {
    const best = result.derivedInsights[0].bestConversion;
    expect(best.moves).toEqual(["dash attack", "pummel", "fthrow", "turnip", "dsmash", "dash attack"]);
  });
});

describe("hitLabel", () => {
  const events = {
    itemHits: [
      {
        attackerSlot: 0 as const,
        frame: HIT_FRAME,
        item: "turnip" as const,
        face: "stitch face",
        label: "stitch face turnip",
        damage: 34,
        victimPercentBefore: 80,
        tookStock: true,
      },
    ],
  };

  it("POSITIVE: an identified item hit takes the item's name", () => {
    expect(hitLabel(events, 0, { frame: HIT_FRAME, moveId: ITEM_THROW_MOVE_ID }, "Peach")).toBe("stitch face turnip");
  });

  it("NEGATIVE: an unidentified Peach item hit says so and names nothing", () => {
    expect(hitLabel(events, 0, { frame: HIT_FRAME + 90, moveId: ITEM_THROW_MOVE_ID }, "Peach")).toBe(
      "thrown item (which one was not identified)",
    );
  });

  it("NEGATIVE: another player's hit on the same frame, or another character's unidentified hit, is not renamed", () => {
    expect(hitLabel(events, 1, { frame: HIT_FRAME, moveId: ITEM_THROW_MOVE_ID }, "Link")).toBe("misc");
    expect(hitLabel(events, 0, { frame: HIT_FRAME, moveId: 15 }, "Peach")).toBe("bair");
  });
});
