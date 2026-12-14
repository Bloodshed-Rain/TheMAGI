import { describe, expect, it } from "vitest";
import { matchPlayer, matchPlayerSlot, findPlayerIdx } from "../src/pipeline/playerIdentity";
import { matchTargetPlayerIndex } from "../src/cornermanLiveMonitor";
import { advanceLiveSet } from "../src/cornerman";
import { classifyGameResult } from "../src/pipeline/helpers";
import { checkReplayLength, ReplayNotReadyError } from "../src/replayRecording";
import type { GameSummary, GameResult } from "../src/pipeline/types";
import type { GameStartType } from "@slippi/slippi-js/node";

const me = { tag: "Local", connectCode: "PLAY#790" };
const other = { tag: "PLAY", connectCode: "PLAY#793" };
const game = { players: [other, me], duration: 120 } as GameSummary;

describe("player identity", () => {
  it("follows the full code across a port swap and a display name change", () => {
    expect(findPlayerIdx(game, " play#790 ")).toBe(1);
    expect(findPlayerIdx({ ...game, players: [game.players[1], game.players[0]] }, "PLAY#790")).toBe(0);
    expect(
      matchPlayer(
        [
          { ...other, tag: me.connectCode },
          { ...me, tag: "New" },
        ],
        me.connectCode,
      )?.tag,
    ).toBe("New");
  });

  it.each(["PLAY#791", "PLAY#0790", "Loc", "LocalPlayer", "", "unknown"])("does not guess for %s", (id) => {
    expect(matchPlayerSlot(game, id)).toBeNull();
    expect(() => findPlayerIdx(game, id)).toThrow(/unique player match/);
    expect(advanceLiveSet(null, { gameSummary: game } as GameResult, id, 0)).toBeNull();
  });

  it("requires one exact match for tags and for codes", () => {
    expect(matchPlayer([other, me], " local ")).toBe(me);
    expect(matchPlayer([other, { ...me, tag: "play" }], "PLAY")).toBeNull();
    expect(matchPlayer([other, { ...me, connectCode: "play#793" }], "PLAY#793")).toBeNull();
    expect(matchPlayer([{ tag: me.connectCode, connectCode: "" }], me.connectCode)).toBeNull();
  });

  it("uses the real port for live stats and refuses a near match", () => {
    const settings = {
      players: [other, me].map((p, index) => ({ ...p, type: 0, playerIndex: index + 2, displayName: p.tag })),
    } as unknown as GameStartType;
    expect(matchTargetPlayerIndex(settings, "PLAY#790")).toBe(3);
    expect(matchTargetPlayerIndex(settings, "PLAY#791")).toBeNull();
  });

  it("keeps identical tags distinct on a quit-out with a known winner", () => {
    const result = {
      ...game.result,
      winner: "Same",
      winnerSlot: 1,
      endMethod: "LRAS",
      finalStocks: [3, 1],
      finalPercents: [0, 0],
    } as GameSummary["result"];
    expect(classifyGameResult(result, "Same", "Same", 1, 80)).toBe("win");
    expect(classifyGameResult(result, "Same", "Same", 0, 80)).toBe("loss");
  });
});

it("rejects an open or truncated Slippi stream before its partial hash can be stored", () => {
  const header = Buffer.from("7b55037261775b2455236c00000000", "hex");
  expect(() => checkReplayLength(header, 4096)).toThrow(ReplayNotReadyError);
  header.writeUInt32BE(5000, 11);
  expect(() => checkReplayLength(header, 4096)).toThrow(ReplayNotReadyError);
  expect(() => checkReplayLength(header, 5015)).not.toThrow();
  expect(() => checkReplayLength(Buffer.from([0x36]), 512)).not.toThrow();
});
