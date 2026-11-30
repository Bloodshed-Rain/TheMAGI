// The sentence that leads each section of the character page, and the small
// derived figures beside the headline numbers. Every sentence is a fixed
// template filled with measured counts: it reports, it never advises. Advice is
// the AI read's job ("The read" card). Pure, so each template can be tested.

import { EVENT_SAMPLE_GUARDS, HABIT_SITUATION_ORDER, type CharacterEventProfile } from "../../../characterEventProfile";
import type { HabitOptionAgg } from "../../../characterEventProfile";
import { countOf, moveLabel, optionLabel, orderBy, routeLabel, situationLabel } from "./shared";

// ── Per-game rows ────────────────────────────────────────────────────

export type GameMetric =
  | "neutralWinRate"
  | "conversionRate"
  | "lCancelRate"
  | "openingsPerKill"
  | "avgDamagePerOpening";

/** A getCharacterGameStats row, as far as this page reads it. */
export type CharacterGameRow = Partial<Record<GameMetric, number | null>> & {
  gameId?: number;
  result?: "win" | "loss" | "draw";
  opponentCharacter?: string;
  opponentTag?: string;
  playedAt?: string | null;
};

/** The games that have a figure, in the order given. */
export function metricValues(rows: CharacterGameRow[], metric: GameMetric): number[] {
  return rows.map((r) => r[metric]).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
}

export function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

// ── Headline figures ─────────────────────────────────────────────────

/** A first-half / last-half comparison needs at least this many games. */
export const HALVES_MIN_GAMES = 10;
/** Smallest gap worth a line: 5 points for a rate, half an opening for openings per kill. */
export const HALVES_MIN_GAP = { rate: 0.05, number: 0.5 } as const;

export interface HalvesNote {
  label: string;
  tone: "good" | "bad";
}

/**
 * "76.8% in your first 6 games, 67.2% in your last 6", when the two halves of
 * the record differ by enough to be worth saying. Values are oldest first.
 * With an odd number of games the middle game belongs to neither half.
 */
export function halvesNote(
  valuesOldestFirst: number[],
  unit: "rate" | "number",
  lowerIsBetter = false,
): HalvesNote | null {
  const n = valuesOldestFirst.length;
  if (n < HALVES_MIN_GAMES) return null;
  const half = Math.floor(n / 2);
  const first = average(valuesOldestFirst.slice(0, half))!;
  const last = average(valuesOldestFirst.slice(n - half))!;
  const gap = last - first;
  if (Math.abs(gap) < HALVES_MIN_GAP[unit]) return null;
  const fmt = (v: number) => (unit === "rate" ? `${(v * 100).toFixed(1)}%` : v.toFixed(1));
  const improved = lowerIsBetter ? gap < 0 : gap > 0;
  return {
    label: `${improved ? "▲" : "▼"} ${fmt(first)} in your first ${half} games, ${fmt(last)} in your last ${half}`,
    tone: improved ? "good" : "bad",
  };
}

/** Games counted in "You won 4 of your last 6". */
export const RECENT_RESULTS_WINDOW = 6;

/** Results are newest first. Null until there are more games than the window, when the strip already says it. */
export function recentResultsLine(resultsNewestFirst: Array<"win" | "loss" | "draw">): string | null {
  if (resultsNewestFirst.length <= RECENT_RESULTS_WINDOW) return null;
  const recent = resultsNewestFirst.slice(0, RECENT_RESULTS_WINDOW);
  return `You won ${recent.filter((r) => r === "win").length} of your last ${RECENT_RESULTS_WINDOW}.`;
}

// ── Habits (shared by the lede and the options card) ─────────────────

export type HabitFilter = "all" | "cornered" | "pressured";

export interface HabitOptionCounts {
  option: string;
  n: number;
  punished: number;
}

export interface HabitSituation {
  situation: string;
  total: number;
  options: HabitOptionCounts[];
  /** The option flagged readable in this situation, if any. */
  readable: string | null;
}

/** Readable: picked more than 4 times in 10 and punished more than half the time. */
export const READABLE_SHARE = 0.4;
export const READABLE_PUNISHED = 0.5;

function countsFor(row: HabitOptionAgg, filter: HabitFilter): { n: number; punished: number } {
  if (filter === "cornered") return { n: row.cornered, punished: row.corneredPunished };
  if (filter === "pressured") return { n: row.pressured, punished: row.pressuredPunished };
  return { n: row.total, punished: row.punished };
}

export function buildHabitSituations(habits: HabitOptionAgg[], filter: HabitFilter): HabitSituation[] {
  const bySituation = new Map<string, HabitOptionCounts[]>();
  for (const row of habits) {
    const { n, punished } = countsFor(row, filter);
    if (n <= 0) continue;
    const list = bySituation.get(row.situation) ?? [];
    list.push({ option: row.option, n, punished });
    bySituation.set(row.situation, list);
  }

  const situations: HabitSituation[] = [];
  for (const [situation, unsorted] of bySituation) {
    const total = unsorted.reduce((sum, o) => sum + o.n, 0);
    if (total < EVENT_SAMPLE_GUARDS.habitSituationMin) continue;
    const options = [...unsorted].sort((a, b) => b.n - a.n || a.option.localeCompare(b.option));
    // Options are sorted by count, so the first that qualifies is the most-picked one.
    const readable =
      options.find(
        (o) =>
          o.n >= EVENT_SAMPLE_GUARDS.habitPunishedRateMin &&
          o.n / total > READABLE_SHARE &&
          o.punished / o.n > READABLE_PUNISHED,
      )?.option ?? null;
    situations.push({ situation, total, options, readable });
  }
  return orderBy(situations, (s) => s.situation, HABIT_SITUATION_ORDER);
}

// ── Section ledes ────────────────────────────────────────────────────

const num = (n: number) => n.toLocaleString("en-US");

/** A whiffed move leads the neutral section only with this many punishable whiffs behind it. */
export const WHIFF_LEDE_MIN = 10;
/** A whiffed move is marked when it is punished more than 4 times in 10. */
export const WHIFF_HOT_RATE = 0.4;

export function neutralLede(
  avgNeutralWinRate: number | null,
  exposure: CharacterEventProfile["whiffs"]["exposure"] | undefined,
): string | null {
  if (avgNeutralWinRate == null) return null;
  const shown = (avgNeutralWinRate * 100).toFixed(1);
  // Compare the figure as printed, so the sentence cannot disagree with the number beside it.
  const printed = Number(shown);
  const first =
    printed > 52
      ? `You win neutral more often than you lose it: ${shown}% on average.`
      : printed < 48
        ? `You lose neutral more often than you win it: you take ${shown}% on average.`
        : "You win neutral about as often as you lose it.";

  const costly = (exposure ?? [])
    .filter((row) => row.opportunities >= WHIFF_LEDE_MIN && row.punished / row.opportunities > WHIFF_HOT_RATE)
    .sort((a, b) => b.punished - a.punished || a.attackLabel.localeCompare(b.attackLabel))[0];
  if (!costly) return first;
  return `${first} The costly whiff is ${moveLabel(costly.attackLabel).toLowerCase()}: ${num(costly.punished)} of the ${num(costly.opportunities)} the opponent could reach were punished.`;
}

/** A finishing move is named only with this many stocks behind it. */
export const FINISHER_LEDE_MIN = 3;

export function punishLede(
  avgOpeningsPerKill: number | null,
  games: number,
  killMoves: CharacterEventProfile["conversions"]["killMoves"] | undefined,
): string | null {
  const parts: string[] = [];
  if (avgOpeningsPerKill != null) {
    parts.push(
      `You need ${avgOpeningsPerKill.toFixed(1)} openings to take a stock, averaged over ${num(games)} ${games === 1 ? "game" : "games"}.`,
    );
  }
  const [top, second] = killMoves ?? [];
  if (top && top.count >= FINISHER_LEDE_MIN) {
    parts.push(
      second && second.count === top.count
        ? `No single move finishes most often: ${moveLabel(top.moveName).toLowerCase()} and ${moveLabel(second.moveName).toLowerCase()} are level at ${num(top.count)} stocks.`
        : `${moveLabel(top.moveName)} has taken ${num(top.count)} stocks, more than any other move.`,
    );
  }
  return parts.length > 0 ? parts.join(" ") : null;
}

export function pressureLede(habits: HabitOptionAgg[] | undefined): string | null {
  const situations = buildHabitSituations(habits ?? [], "all");
  if (situations.length === 0) return null;
  for (const s of situations) {
    const pick = s.options.find((o) => o.option === s.readable);
    if (!pick) continue;
    return `${situationLabel(s.situation)}, you pick ${optionLabel(pick.option).toLowerCase()} ${countOf(pick.n, s.total)} times, and ${num(pick.punished)} of those ${num(pick.n)} were punished.`;
  }
  return "No option here is both your usual pick and punished more than half the time.";
}

/** A recovery route is compared with another only with this many attempts on it. */
export const ROUTE_LEDE_MIN = 5;
/** Two routes are contrasted when their lost-stock rates differ by at least this much. */
export const ROUTE_LEDE_GAP = 0.15;

export function offstageLede(recovery: CharacterEventProfile["recovery"] | undefined): string | null {
  if (!recovery || recovery.ownSpans === 0) return null;
  if (recovery.ownSpans < EVENT_SAMPLE_GUARDS.recoveryRouteMin) {
    return `${num(recovery.ownSpans)} ${recovery.ownSpans === 1 ? "recovery" : "recoveries"} recorded so far. Routes are compared from ${EVENT_SAMPLE_GUARDS.recoveryRouteMin}.`;
  }
  const routes = recovery.routes.filter((r) => r.total >= ROUTE_LEDE_MIN);
  const rate = (r: { total: number; died: number }) => r.died / r.total;
  // On a tie the route with more attempts behind it is the one named.
  const worst = [...routes].sort((a, b) => rate(b) - rate(a) || b.total - a.total)[0];
  const best = [...routes].sort((a, b) => rate(a) - rate(b) || b.total - a.total)[0];
  if (worst && best && worst !== best && rate(worst) - rate(best) >= ROUTE_LEDE_GAP) {
    const worstName = routeLabel(worst.route).toLowerCase();
    const bestName = routeLabel(best.route).toLowerCase();
    return `Recovering ${worstName} is where the stocks go: ${countOf(worst.died, worst.total)} ${worstName} recoveries ended in a lost stock, against ${countOf(best.died, best.total)} ${bestName}.`;
  }
  const died = recovery.routes.reduce((sum, r) => sum + r.died, 0);
  const total = recovery.routes.reduce((sum, r) => sum + r.total, 0);
  if (total === 0) return null;
  return `${countOf(died, total)} recoveries ended in a lost stock, with no route clearly worse than the others.`;
}

export function deathsLede(deaths: CharacterEventProfile["deaths"] | undefined): string | null {
  if (!deaths || deaths.total === 0) return null;
  const parts: string[] = [];
  if (deaths.avgDeathPercent != null) {
    parts.push(`You lose a stock at ${Math.round(deaths.avgDeathPercent)}% on average.`);
  }
  if (deaths.total >= EVENT_SAMPLE_GUARDS.deathVerdictMin) {
    const count = (verdict: string) => deaths.verdicts.find((v) => v.verdict === verdict)?.count ?? 0;
    const noDI = count("NO_DI");
    const badDI = count("WRONG_DI");
    parts.push(
      noDI + badDI > 0
        ? `On ${countOf(noDI + badDI, deaths.total)} the DI did not help: ${num(noDI)} with no DI, ${num(badDI)} with bad DI.`
        : `None of your ${num(deaths.total)} lost stocks came with no DI or bad DI.`,
    );
  }
  return parts.length > 0 ? parts.join(" ") : null;
}

export interface RecordRow {
  name: string;
  gamesPlayed: number;
  wins: number;
  losses: number;
}

/** Trust gates for the stage and matchup rows: fewer games than this and the row is dimmed. */
export const STAGE_TRUST_MIN = 3;
export const MATCHUP_TRUST_MIN = 5;

export function winRateOf(row: { wins: number; losses: number }): number {
  const decided = row.wins + row.losses;
  return decided > 0 ? row.wins / decided : 0;
}

export function matchupsLede(totalGames: number, matchups: RecordRow[], stages: RecordRow[]): string | null {
  const parts: string[] = [];
  const mostPlayed = [...matchups].sort((a, b) => b.gamesPlayed - a.gamesPlayed || a.name.localeCompare(b.name))[0];
  if (mostPlayed && totalGames > 0) {
    parts.push(
      `${mostPlayed.name} is ${num(mostPlayed.gamesPlayed)} of your ${num(totalGames)} games, and you are ${mostPlayed.wins}–${mostPlayed.losses} against ${mostPlayed.name}.`,
    );
  }
  const trusted = stages.filter((s) => s.gamesPlayed >= STAGE_TRUST_MIN && s.wins + s.losses > 0);
  if (trusted.length >= 2) {
    const ranked = [...trusted].sort(
      (a, b) => winRateOf(b) - winRateOf(a) || b.gamesPlayed - a.gamesPlayed || a.name.localeCompare(b.name),
    );
    const best = ranked[0]!;
    if (winRateOf(best) > winRateOf(ranked[1]!)) {
      parts.push(`${best.name} is your best stage at ${best.wins}–${best.losses}.`);
    }
  }
  return parts.length > 0 ? parts.join(" ") : null;
}
