import { describe, it, expect } from "vitest";
import {
  HALVES_MIN_GAMES,
  RECENT_RESULTS_WINDOW,
  buildHabitSituations,
  deathsLede,
  halvesNote,
  matchupsLede,
  neutralLede,
  offstageLede,
  pressureLede,
  punishLede,
  recentResultsLine,
} from "../src/renderer/pages/characters/ledes";
import { moveLabel, optionLabel } from "../src/renderer/pages/characters/shared";
import { EVENT_SAMPLE_GUARDS, type CharacterEventProfile, type HabitOptionAgg } from "../src/characterEventProfile";

function habit(situation: string, option: string, total: number, punished: number): HabitOptionAgg {
  return { situation, option, total, punished, cornered: 0, corneredPunished: 0, pressured: 0, pressuredPunished: 0 };
}

function recovery(routes: Array<{ route: string; total: number; died: number }>): CharacterEventProfile["recovery"] {
  return {
    ownSpans: routes.reduce((sum, r) => sum + r.total, 0),
    routes,
    djEarly: { total: 0, died: 0 },
    contested: { total: 0, died: 0 },
    landings: [],
    edgeguard: { opportunities: 0, byDepth: [], invincibleLedgeSpans: 0 },
  };
}

function deaths(total: number, verdicts: Record<string, number>, avgDeathPercent: number | null = 98) {
  return {
    total,
    avgDeathPercent,
    verdicts: Object.entries(verdicts).map(([verdict, count]) => ({ verdict, count })),
    resourceFaults: 0,
    killerMoves: [],
    directions: [],
    throwDI: [],
  } satisfies CharacterEventProfile["deaths"];
}

describe("halvesNote", () => {
  it("compares the first and last halves when they differ enough", () => {
    const values = [...Array(6).fill(0.768), ...Array(6).fill(0.672)];
    expect(halvesNote(values, "rate")).toEqual({
      label: "▼ 76.8% in your first 6 games, 67.2% in your last 6",
      tone: "bad",
    });
  });

  it("treats a drop as an improvement when lower is better", () => {
    const values = [...Array(5).fill(6), ...Array(5).fill(5)];
    expect(halvesNote(values, "number", true)).toEqual({
      label: "▲ 6.0 in your first 5 games, 5.0 in your last 5",
      tone: "good",
    });
  });

  it("leaves the middle game out of both halves when the count is odd", () => {
    const values = [...Array(5).fill(0.4), 0.99, ...Array(5).fill(0.6)];
    expect(halvesNote(values, "rate")?.label).toBe("▲ 40.0% in your first 5 games, 60.0% in your last 5");
  });

  it("says nothing below the minimum games or below the minimum gap", () => {
    expect(halvesNote(Array(HALVES_MIN_GAMES - 1).fill(0.5), "rate")).toBeNull();
    expect(halvesNote([...Array(6).fill(0.5), ...Array(6).fill(0.54)], "rate")).toBeNull();
    expect(halvesNote([...Array(6).fill(5), ...Array(6).fill(5.4)], "number", true)).toBeNull();
  });
});

describe("recentResultsLine", () => {
  it("counts wins in the newest games only", () => {
    const results = ["win", "loss", "win", "win", "draw", "win", "loss", "loss"] as const;
    expect(recentResultsLine([...results])).toBe(`You won 4 of your last ${RECENT_RESULTS_WINDOW}.`);
  });

  it("is omitted when the strip already shows every game", () => {
    expect(recentResultsLine(["win", "win", "loss", "win", "win", "win"])).toBeNull();
  });
});

describe("buildHabitSituations", () => {
  const habits = [
    habit("ledge", "roll", 13, 8),
    habit("ledge", "stand", 7, 2),
    habit("ledge", "jump", 5, 1),
    habit("ledge", "getup attack", 4, 2),
    habit("knockdown", "tech in place", 6, 1),
  ];

  it("flags the option picked more than 4 in 10 and punished more than half the time", () => {
    const [ledge] = buildHabitSituations(habits, "all");
    expect(ledge?.situation).toBe("ledge");
    expect(ledge?.total).toBe(29);
    expect(ledge?.readable).toBe("roll");
  });

  it("drops a situation with too few examples", () => {
    expect(buildHabitSituations(habits, "all").map((s) => s.situation)).toEqual(["ledge"]);
  });

  it("does not flag an option that is common but punished half the time or less", () => {
    const even = [habit("ledge", "roll", 10, 5), habit("ledge", "stand", 10, 9)];
    // "stand" is punished 9 of 10 but picked exactly half the time, which is above 4 in 10: it is the readable one.
    expect(buildHabitSituations(even, "all")[0]?.readable).toBe("stand");
    const safe = [habit("ledge", "roll", 12, 6), habit("ledge", "stand", 8, 1)];
    expect(buildHabitSituations(safe, "all")[0]?.readable).toBeNull();
  });

  it("does not flag an option with too few picks to judge", () => {
    const few = [
      habit("ledge", "roll", EVENT_SAMPLE_GUARDS.habitPunishedRateMin - 1, 7),
      habit("ledge", "stand", 5, 0),
      habit("ledge", "jump", 4, 0),
    ];
    expect(buildHabitSituations(few, "all")[0]?.readable).toBeNull();
  });

  it("counts only cornered instances under the cornered filter", () => {
    const row = { ...habit("ledge", "roll", 30, 10), cornered: 16, corneredPunished: 12 };
    const [ledge] = buildHabitSituations([row], "cornered");
    expect(ledge?.total).toBe(16);
    expect(ledge?.options[0]).toEqual({ option: "roll", n: 16, punished: 12 });
  });
});

describe("section ledes", () => {
  it("describes neutral from the figure as printed, and names the costliest whiff", () => {
    const exposure = [
      { attackLabel: "fsmash", total: 21, opportunities: 17, punished: 9 },
      { attackLabel: "grab", total: 15, opportunities: 12, punished: 7 },
      { attackLabel: "fair", total: 34, opportunities: 22, punished: 6 },
    ];
    expect(neutralLede(0.52, exposure)).toBe(
      "You win neutral about as often as you lose it. The costly whiff is forward smash: 9 of the 17 the opponent could reach were punished.",
    );
    expect(neutralLede(0.561, [])).toBe("You win neutral more often than you lose it: 56.1% on average.");
    expect(neutralLede(0.43, undefined)).toBe(
      "You lose neutral more often than you win it: you take 43.0% on average.",
    );
  });

  it("names no whiff without enough punishable whiffs or a high enough punished rate", () => {
    const small = [{ attackLabel: "fsmash", total: 9, opportunities: 9, punished: 9 }];
    const safe = [{ attackLabel: "fair", total: 40, opportunities: 30, punished: 12 }];
    expect(neutralLede(0.5, small)).toBe("You win neutral about as often as you lose it.");
    expect(neutralLede(0.5, safe)).toBe("You win neutral about as often as you lose it.");
    expect(neutralLede(null, small)).toBeNull();
  });

  it("names the top finisher, and no single finisher on a tie", () => {
    const killMoves = [
      { moveId: 10, moveName: "fsmash", count: 7, avgKillPercent: 95 },
      { moveId: 17, moveName: "dair", count: 4, avgKillPercent: 60 },
    ];
    expect(punishLede(5.21, 12, killMoves)).toBe(
      "You need 5.2 openings to take a stock, averaged over 12 games. Forward smash has taken 7 stocks, more than any other move.",
    );
    const tied = [killMoves[0]!, { ...killMoves[1]!, count: 7 }];
    expect(punishLede(null, 12, tied)).toBe(
      "No single move finishes most often: forward smash and down air are level at 7 stocks.",
    );
    expect(punishLede(null, 12, [{ ...killMoves[0]!, count: 2 }])).toBeNull();
  });

  it("reports the readable option with its counts, or that there is none", () => {
    const readable = [habit("ledge", "roll", 13, 8), habit("ledge", "stand", 16, 2)];
    expect(pressureLede(readable)).toBe("On the ledge, you pick roll 13 of 29 times, and 8 of those 13 were punished.");
    const none = [habit("ledge", "roll", 10, 2), habit("ledge", "stand", 10, 2)];
    expect(pressureLede(none)).toBe("No option here is both your usual pick and punished more than half the time.");
    expect(pressureLede([habit("ledge", "roll", 3, 3)])).toBeNull();
  });

  it("contrasts the worst recovery route with the best when they differ clearly", () => {
    const routes = [
      { route: "high", total: 16, died: 4 },
      { route: "mid", total: 12, died: 3 },
      { route: "low", total: 19, died: 11 },
    ];
    expect(offstageLede(recovery(routes))).toBe(
      "Recovering low is where the stocks go: 11 of 19 low recoveries ended in a lost stock, against 4 of 16 high.",
    );
  });

  it("makes no route claim when the routes are close or the sample is small", () => {
    const close = [
      { route: "high", total: 15, died: 5 },
      { route: "low", total: 15, died: 6 },
    ];
    expect(offstageLede(recovery(close))).toBe(
      "11 of 30 recoveries ended in a lost stock, with no route clearly worse than the others.",
    );
    const small = [{ route: "low", total: 6, died: 6 }];
    expect(offstageLede(recovery(small))).toBe(
      `6 recoveries recorded so far. Routes are compared from ${EVENT_SAMPLE_GUARDS.recoveryRouteMin}.`,
    );
    expect(offstageLede(recovery([]))).toBeNull();
  });

  it("counts no-DI and bad-DI stocks out of all lost stocks", () => {
    const verdicts = { NO_DI: 9, WRONG_DI: 6, OK_DI: 8, GOOD_DI: 7, FAILED_RECOVERY: 8, SD: 3 };
    expect(deathsLede(deaths(41, verdicts))).toBe(
      "You lose a stock at 98% on average. On 15 of 41 the DI did not help: 9 with no DI, 6 with bad DI.",
    );
  });

  it("makes no DI claim below the verdict sample guard", () => {
    expect(deathsLede(deaths(EVENT_SAMPLE_GUARDS.deathVerdictMin - 1, { NO_DI: 10 }))).toBe(
      "You lose a stock at 98% on average.",
    );
    expect(deathsLede(deaths(0, {}))).toBeNull();
    expect(deathsLede(deaths(25, { GOOD_DI: 25 }, null))).toBe(
      "None of your 25 lost stocks came with no DI or bad DI.",
    );
  });

  it("names the most-played matchup and the best trusted stage", () => {
    const matchups = [
      { name: "Fox", gamesPlayed: 5, wins: 2, losses: 3 },
      { name: "Falco", gamesPlayed: 3, wins: 2, losses: 1 },
    ];
    const stages = [
      { name: "Battlefield", gamesPlayed: 4, wins: 3, losses: 1 },
      { name: "Yoshi's Story", gamesPlayed: 3, wins: 1, losses: 2 },
      { name: "Final Destination", gamesPlayed: 2, wins: 2, losses: 0 },
    ];
    expect(matchupsLede(12, matchups, stages)).toBe(
      "Fox is 5 of your 12 games, and you are 2–3 against Fox. Battlefield is your best stage at 3–1.",
    );
  });

  it("names no best stage from one trusted stage or a tie at the top", () => {
    const matchups = [{ name: "Fox", gamesPlayed: 5, wins: 2, losses: 3 }];
    const one = [{ name: "Battlefield", gamesPlayed: 4, wins: 3, losses: 1 }];
    const tie = [
      { name: "Battlefield", gamesPlayed: 4, wins: 2, losses: 2 },
      { name: "Dream Land", gamesPlayed: 4, wins: 2, losses: 2 },
    ];
    expect(matchupsLede(5, matchups, one)).toBe("Fox is 5 of your 5 games, and you are 2–3 against Fox.");
    expect(matchupsLede(5, matchups, tie)).toBe("Fox is 5 of your 5 games, and you are 2–3 against Fox.");
    expect(matchupsLede(0, [], [])).toBeNull();
  });
});

describe("labels keep the pipeline's meaning", () => {
  it("does not rename a tech roll's direction to toward or away", () => {
    expect(optionLabel("tech roll forward")).toBe("Tech roll forward");
    expect(optionLabel("tech roll backward")).toBe("Tech roll backward");
  });

  it("spells out OOS and the pipeline's move names", () => {
    expect(optionLabel("grab OOS")).toBe("Grab out of shield");
    expect(moveLabel("fsmash")).toBe("Forward smash");
    expect(moveLabel("up b")).toBe("Up special");
    expect(moveLabel("up throw")).toBe("Up throw");
  });
});
