// Early-vs-recent figures for the career analysis and the Dashboard's career
// card. They are ratios of each window's totals: a per-game rate stores 0 for
// a game with nothing in its denominator, and averaging those zeros made a
// window with fewer kills look like it needed fewer openings per kill.

import { describe, it, expect } from "vitest";
import {
  buildCareerDrift,
  selectCareerProgress,
  CAREER_PROGRESS_MAX_ITEMS,
  CAREER_PROGRESS_MIN_RATE_GAIN,
  type CareerDrift,
  type CareerDriftRow,
  type CareerWindowSums,
} from "../src/careerAnalysis";

const sums = (overrides: Partial<CareerWindowSums> = {}): CareerWindowSums => ({
  games: 20,
  wins: 8,
  losses: 12,
  neutralWins: 512,
  neutralLosses: 649,
  openings: 498,
  conversions: 271,
  kills: 66,
  damage: 8715,
  recoveryAttempts: 120,
  recoveries: 84,
  edgeguardAttempts: 90,
  edgeguards: 27,
  ...overrides,
});

const row = (drift: CareerDrift, key: CareerDriftRow["key"]) => drift.rows.find((r) => r.key === key);

describe("buildCareerDrift", () => {
  it("POSITIVE: every figure is its window's totals divided, with those totals kept beside it", () => {
    const drift = buildCareerDrift(20, sums(), sums({ wins: 13, losses: 7, neutralWins: 640, neutralLosses: 584 }));
    expect(drift.windowGames).toBe(20);
    expect(row(drift, "winRate")).toMatchObject({
      label: "win rate",
      unit: "pct",
      better: "higher",
      early: 0.4,
      recent: 0.65,
      earlyCounts: [8, 20],
      recentCounts: [13, 20],
      countLabels: ["wins", "decided games"],
    });
    expect(row(drift, "neutralWinRate")).toMatchObject({ early: 0.441, recent: 0.5229, recentCounts: [640, 1224] });
    expect(row(drift, "conversionRate")).toMatchObject({ early: 0.5442, earlyCounts: [271, 498] });
    expect(row(drift, "openingsPerKill")).toMatchObject({ early: 7.5455, better: "lower", earlyCounts: [498, 66] });
    expect(row(drift, "damagePerOpening")).toMatchObject({ early: 17.5, earlyCounts: [8715, 498] });
  });

  it("POSITIVE: a draw is not a decided game", () => {
    const drift = buildCareerDrift(20, sums({ wins: 9, losses: 9 }), sums());
    expect(row(drift, "winRate")!.earlyCounts).toEqual([9, 18]);
  });

  it("NEGATIVE: games with no kills do not make openings per kill look better", () => {
    // Two games: 10 openings for 2 kills, then 4 openings for no kill. Averaging the
    // stored per-game values (5.0 and 0) gave 2.5; the window really needed 7 openings per kill.
    const early = sums({ openings: 14, kills: 2 });
    expect(row(buildCareerDrift(20, early, sums()), "openingsPerKill")!.early).toBe(7);
  });

  it("NEGATIVE: a measure with nothing in a denominator in either window is left out, not shown as 0", () => {
    const drift = buildCareerDrift(20, sums({ kills: 0 }), sums({ recoveryAttempts: 0, recoveries: 0 }));
    expect(row(drift, "openingsPerKill")).toBeUndefined();
    expect(row(drift, "recoveries")).toBeUndefined();
    expect(row(drift, "neutralWinRate")).toBeDefined();
  });

  it("NEGATIVE: no average death percent and no L-cancel rate, which cannot be pooled from stored totals", () => {
    const labels = buildCareerDrift(20, sums(), sums()).rows.map((r) => r.label);
    expect(labels).toEqual([
      "win rate",
      "neutral win rate",
      "conversion rate",
      "openings per kill",
      "damage per opening",
      "edgeguard success rate",
      "recovery success rate",
    ]);
  });
});

describe("selectCareerProgress", () => {
  const recent = sums({
    wins: 13,
    losses: 7,
    neutralWins: 640,
    neutralLosses: 584,
    openings: 611,
    conversions: 372,
    kills: 104,
    damage: 12403,
  });

  it("POSITIVE: lists what moved in the right direction, biggest relative gain first", () => {
    const progress = selectCareerProgress(buildCareerDrift(20, sums(), recent))!;
    expect(progress.windowGames).toBe(20);
    expect(progress.improved.map((r) => r.key)).toEqual(["winRate", "openingsPerKill", "neutralWinRate"]);
  });

  it("POSITIVE: fewer openings per kill counts as an improvement; more does not", () => {
    const better = selectCareerProgress(buildCareerDrift(20, sums(), sums({ kills: 90 })))!;
    expect(better.improved.map((r) => r.key)).toEqual(["openingsPerKill"]);
    const worse = selectCareerProgress(buildCareerDrift(20, sums(), sums({ kills: 50 })))!;
    expect(worse.improved).toEqual([]);
  });

  it("NEGATIVE: a number that fell, or moved less than the minimum, is not an improvement", () => {
    const fell = selectCareerProgress(buildCareerDrift(20, recent, sums()))!;
    expect(fell.improved).toEqual([]);
    // 44.1% → 45.5% is under the two-point minimum.
    const small = selectCareerProgress(buildCareerDrift(20, sums(), sums({ neutralWins: 528, neutralLosses: 633 })))!;
    expect(small.improved).toEqual([]);
    expect(CAREER_PROGRESS_MIN_RATE_GAIN).toBe(0.02);
  });

  it("NEGATIVE: edgeguard and recovery rates stay out of the card even when they rose", () => {
    const drift = buildCareerDrift(20, sums(), sums({ recoveries: 110, edgeguards: 60 }));
    expect(row(drift, "recoveries")!.recent).toBeGreaterThan(row(drift, "recoveries")!.early);
    expect(selectCareerProgress(drift)!.improved).toEqual([]);
  });

  it("NEGATIVE: never more than the card has room for", () => {
    const all = sums({ wins: 19, losses: 1, neutralWins: 900, conversions: 480, kills: 160, damage: 16000 });
    expect(selectCareerProgress(buildCareerDrift(20, sums(), all))!.improved).toHaveLength(CAREER_PROGRESS_MAX_ITEMS);
  });

  it("NEGATIVE: no drift, no progress", () => {
    expect(selectCareerProgress(null)).toBeNull();
  });
});
