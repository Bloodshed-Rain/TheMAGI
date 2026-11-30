import { describe, expect, it } from "vitest";
import {
  PLAY_RECORD_DAY_START_HOUR,
  playRecordQueryFloor,
  playRecordWindowStart,
  tallyPlayRecord,
  type PlayRecordGame,
} from "../src/playRecord";

// Local-time constructors keep these independent of the machine's timezone.
const at = (day: number, hour: number, minute = 0) => new Date(2026, 10, day, hour, minute, 0, 0);
const game = (when: Date, result: PlayRecordGame["result"]): PlayRecordGame => ({
  playedAt: when.toISOString(),
  result,
});

describe("session record window", () => {
  it("starts at 6 AM of the current day when no reset is stored", () => {
    expect(PLAY_RECORD_DAY_START_HOUR).toBe(6);
    expect(playRecordWindowStart(null, at(22, 20))).toEqual({ since: at(22, 6), fromReset: false });
  });
  it("keeps the previous day's 6 AM start through a session that runs past midnight", () => {
    expect(playRecordWindowStart(null, at(23, 1, 30))).toEqual({ since: at(22, 6), fromReset: false });
    expect(playRecordWindowStart(null, at(23, 5, 59))).toEqual({ since: at(22, 6), fromReset: false });
  });
  it("rolls over exactly at 6 AM", () => {
    expect(playRecordWindowStart(null, at(23, 6))).toEqual({ since: at(23, 6), fromReset: false });
  });
  it("starts at a reset pressed during the current day of play", () => {
    const reset = at(22, 21, 14);
    expect(playRecordWindowStart(reset.toISOString(), at(22, 23))).toEqual({ since: reset, fromReset: true });
    // Still the same day of play after midnight.
    expect(playRecordWindowStart(reset.toISOString(), at(23, 2))).toEqual({ since: reset, fromReset: true });
  });
  it("ignores a reset from an earlier day of play", () => {
    const reset = at(21, 21, 14).toISOString();
    expect(playRecordWindowStart(reset, at(22, 19))).toEqual({ since: at(22, 6), fromReset: false });
    // A reset at 5:30 AM belongs to the day of play that ends at 6 AM.
    expect(playRecordWindowStart(at(22, 5, 30).toISOString(), at(22, 6, 1))).toEqual({
      since: at(22, 6),
      fromReset: false,
    });
  });
  it.each([undefined, 12345, "", "not a date", {}])("ignores an unreadable reset %j", (value) => {
    expect(playRecordWindowStart(value, at(22, 20))).toEqual({ since: at(22, 6), fromReset: false });
  });
  it("ignores a reset set in the future", () => {
    expect(playRecordWindowStart(at(22, 21).toISOString(), at(22, 20))).toEqual({ since: at(22, 6), fromReset: false });
  });
  it("gives a query floor two days before the window in UTC", () => {
    expect(playRecordQueryFloor(new Date("2026-11-22T11:00:00.000Z"))).toBe("2026-11-20");
    expect(playRecordQueryFloor(new Date("2026-01-01T00:30:00.000Z"))).toBe("2025-12-30");
  });
});

describe("session record tally", () => {
  const since = at(22, 6).getTime();

  it("counts wins and losses that started inside the window", () => {
    const games = [game(at(22, 21), "win"), game(at(22, 20), "loss"), game(at(22, 19), "win")];
    expect(tallyPlayRecord(games, since)).toEqual({
      wins: 2,
      losses: 1,
      undecided: 0,
      streak: { type: "win", count: 1 },
    });
  });
  it("includes a game that started exactly when the window opened and excludes one a second earlier", () => {
    const games = [game(new Date(since), "win"), game(new Date(since - 1000), "win")];
    expect(tallyPlayRecord(games, since)).toMatchObject({ wins: 1, losses: 0 });
  });
  it("leaves out games before the window, including yesterday's", () => {
    const games = [game(at(21, 23), "win"), game(at(22, 5, 59), "loss")];
    expect(tallyPlayRecord(games, since)).toEqual({ wins: 0, losses: 0, undecided: 0, streak: null });
  });
  it("counts draws as undecided, never as a win or a loss", () => {
    const games = [game(at(22, 21), "draw"), game(at(22, 20), "win")];
    expect(tallyPlayRecord(games, since)).toEqual({
      wins: 1,
      losses: 0,
      undecided: 1,
      streak: { type: "win", count: 1 },
    });
  });
  it("leaves out games with a missing or unreadable start time", () => {
    const games: PlayRecordGame[] = [
      { playedAt: null, result: "win" },
      { playedAt: "", result: "win" },
      { playedAt: "garbage", result: "loss" },
    ];
    expect(tallyPlayRecord(games, since)).toEqual({ wins: 0, losses: 0, undecided: 0, streak: null });
  });
  it("reads Slippi's second-precision timestamps and timestamps with an offset", () => {
    const sinceUtc = Date.parse("2026-11-22T11:00:00.000Z");
    const games: PlayRecordGame[] = [
      { playedAt: "2026-11-22T11:00:00Z", result: "win" },
      // 05:59:59 at -05:00 is 10:59:59 UTC: one second before the window.
      { playedAt: "2026-11-22T05:59:59-05:00", result: "win" },
      // 06:00:01 at -05:00 is 11:00:01 UTC: inside it, though its text sorts lower.
      { playedAt: "2026-11-22T06:00:01-05:00", result: "loss" },
    ];
    expect(tallyPlayRecord(games, sinceUtc)).toMatchObject({ wins: 1, losses: 1 });
  });
});

describe("session record streak", () => {
  const since = at(22, 6).getTime();

  it("counts consecutive results ending at the most recent game", () => {
    const games = [
      game(at(22, 22), "win"),
      game(at(22, 21), "win"),
      game(at(22, 20), "win"),
      game(at(22, 19), "loss"),
      game(at(22, 18), "win"),
    ];
    expect(tallyPlayRecord(games, since).streak).toEqual({ type: "win", count: 3 });
  });
  it("reports a losing streak the same way", () => {
    const games = [game(at(22, 22), "loss"), game(at(22, 21), "loss"), game(at(22, 20), "win")];
    expect(tallyPlayRecord(games, since).streak).toEqual({ type: "loss", count: 2 });
  });
  it("orders by start time, not by the order the rows arrive in", () => {
    const games = [game(at(22, 19), "loss"), game(at(22, 22), "win"), game(at(22, 21), "win")];
    expect(tallyPlayRecord(games, since).streak).toEqual({ type: "win", count: 2 });
  });
  it("is neither extended nor ended by an undecided game", () => {
    const games = [
      game(at(22, 22), "draw"),
      game(at(22, 21), "win"),
      game(at(22, 20), "draw"),
      game(at(22, 19), "win"),
      game(at(22, 18), "loss"),
    ];
    expect(tallyPlayRecord(games, since)).toEqual({
      wins: 2,
      losses: 1,
      undecided: 2,
      streak: { type: "win", count: 2 },
    });
  });
  it("does not reach back before the window", () => {
    const games = [game(at(22, 7), "win"), game(at(22, 5), "win"), game(at(21, 23), "win")];
    expect(tallyPlayRecord(games, since).streak).toEqual({ type: "win", count: 1 });
  });
  it("is null when the window has no decided game", () => {
    expect(tallyPlayRecord([game(at(22, 20), "draw")], since).streak).toBeNull();
    expect(tallyPlayRecord([], since).streak).toBeNull();
  });
});
