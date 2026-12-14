import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { processGame } from "../src/pipeline";
import { importReplay, importReplays } from "../src/importer";

const insert = vi.hoisted(() => vi.fn(() => 42));
vi.mock("../src/parsePool", () => ({
  parsePool: {
    parse: async (file: string, number: number) => {
      const game = processGame(file, number);
      if (file.endsWith("game2.slp")) game.gameSummary.players[1].connectCode = "INRI#667";
      return game;
    },
  },
}));
vi.mock("../src/coachingArchive", () => ({ saveStudyMovement: vi.fn() }));
vi.mock("../src/db", () => ({
  getDb: () => ({ transaction: (fn: () => unknown) => fn, prepare: () => ({ run: vi.fn() }) }),
  replayExists: () => false,
  createSession: () => 1,
  updateSession: vi.fn(),
  insertGame: insert,
  insertGameStats: vi.fn(),
  insertSignatureStats: vi.fn(),
  insertHighlights: vi.fn(),
  insertConversionEvents: vi.fn(),
  insertStockDeaths: vi.fn(),
  insertThrowDIRows: vi.fn(),
  insertRecoverySpans: vi.fn(),
  insertShieldBlocks: vi.fn(),
  insertWhiffEvents: vi.fn(),
  insertHabitInstances: vi.fn(),
  setGameEventsVersion: vi.fn(),
}));

describe("replay imports from a single profile", () => {
  const good = path.resolve(__dirname, "fixtures/game1.slp");
  const other = path.resolve(__dirname, "fixtures/game2.slp");

  it("refuses a different code even if a tag or code prefix resembles it", async () => {
    insert.mockClear();
    await expect(importReplay(other, "INRI#666")).rejects.toThrow(/unique player match/);
    await expect(importReplay(good, null)).rejects.toThrow(/unique player match/);
    expect(insert).not.toHaveBeenCalled();
  });

  it("reports a mismatch without losing the second player's valid game in the same batch", async () => {
    insert.mockClear();
    const result = await importReplays([other, good], "inri#666");
    expect(result.errors).toBe(1);
    expect(result.errorDetails[0]?.filePath).toBe(other);
    expect(result.imported.map((entry) => entry.gameId)).toEqual([undefined, 42]);
    expect(insert).toHaveBeenCalledOnce();
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({ playerConnectCode: "INRI#666", opponentConnectCode: "SLOP#790" }),
    );
  });
});
