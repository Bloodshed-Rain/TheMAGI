// Shared main↔renderer contract for the all-games ("career") coaching
// analysis shown on the Dashboard. The prompt itself lives in
// src/pipeline/prompt.ts (SYSTEM_PROMPT_CAREER / assembleCareerPrompt); the
// handler is analyze:career in src/main/handlers/analysis.ts.

/** Fewer recorded games than this and the analysis is not offered at all. */
export const CAREER_ANALYSIS_MIN_GAMES = 10;
/** "Recent" column of the measured-pattern block: the newest N games. */
export const CAREER_RECENT_WINDOW_GAMES = 30;
/** Early-vs-recent drift compares the oldest N games with the newest N. */
export const CAREER_DRIFT_WINDOW_GAMES = 20;
/** Per-character pattern rows: the player's N most-played characters. */
export const CAREER_TOP_CHARACTERS = 3;
/** Per-matchup pattern rows: the N most common opponent characters. */
export const CAREER_TOP_MATCHUPS = 6;
/** Upper bound on games per pattern query ("all games"). */
export const CAREER_ALL_GAMES_LIMIT = 100000;

/**
 * Totals over one window of games (the oldest N or the newest N), straight
 * from game_stats and games. Every early-vs-recent figure is a ratio of two of
 * these, so a game with no kills, no openings or no recovery attempts adds
 * nothing to either side instead of counting as a zero.
 */
export interface CareerWindowSums {
  games: number;
  wins: number;
  losses: number;
  neutralWins: number;
  neutralLosses: number;
  openings: number;
  conversions: number;
  kills: number;
  /** Damage dealt from openings: sum of each game's damage per opening times its openings. */
  damage: number;
  recoveryAttempts: number;
  recoveries: number;
  edgeguardAttempts: number;
  edgeguards: number;
}

export interface CareerDriftRow {
  key:
    | "winRate"
    | "neutralWinRate"
    | "conversionRate"
    | "openingsPerKill"
    | "damagePerOpening"
    | "edgeguards"
    | "recoveries";
  label: string;
  unit: "pct" | "num";
  /** Which direction counts as getting better. */
  better: "higher" | "lower";
  early: number;
  recent: number;
  /** The two totals behind each window's figure: numerator, denominator. */
  earlyCounts: [number, number];
  recentCounts: [number, number];
  /** What the two totals are, for display: ["neutral exchanges won", "neutral exchanges"]. */
  countLabels: [string, string];
}

export interface CareerDrift {
  /** Games in each window (oldest N vs newest N, never overlapping). */
  windowGames: number;
  rows: CareerDriftRow[];
}

const round4 = (x: number) => Math.round(x * 10000) / 10000;

const CAREER_DRIFT_MEASURES: {
  key: CareerDriftRow["key"];
  label: string;
  unit: "pct" | "num";
  better: "higher" | "lower";
  countLabels: [string, string];
  counts: (w: CareerWindowSums) => [number, number];
}[] = [
  {
    key: "winRate",
    label: "win rate",
    unit: "pct",
    better: "higher",
    countLabels: ["wins", "decided games"],
    counts: (w) => [w.wins, w.wins + w.losses],
  },
  {
    key: "neutralWinRate",
    label: "neutral win rate",
    unit: "pct",
    better: "higher",
    countLabels: ["neutral exchanges won", "neutral exchanges"],
    counts: (w) => [w.neutralWins, w.neutralWins + w.neutralLosses],
  },
  {
    key: "conversionRate",
    label: "conversion rate",
    unit: "pct",
    better: "higher",
    countLabels: ["openings converted", "openings"],
    counts: (w) => [w.conversions, w.openings],
  },
  {
    key: "openingsPerKill",
    label: "openings per kill",
    unit: "num",
    better: "lower",
    countLabels: ["openings", "kills"],
    counts: (w) => [w.openings, w.kills],
  },
  {
    key: "damagePerOpening",
    label: "damage per opening",
    unit: "num",
    better: "higher",
    countLabels: ["damage", "openings"],
    counts: (w) => [Math.round(w.damage), w.openings],
  },
  {
    key: "edgeguards",
    label: "edgeguard success rate",
    unit: "pct",
    better: "higher",
    countLabels: ["edgeguards that took the stock", "edgeguard attempts"],
    counts: (w) => [Math.round(w.edgeguards), w.edgeguardAttempts],
  },
  {
    key: "recoveries",
    label: "recovery success rate",
    unit: "pct",
    better: "higher",
    countLabels: ["recoveries made", "recovery attempts"],
    counts: (w) => [Math.round(w.recoveries), w.recoveryAttempts],
  },
];

/**
 * Early-vs-recent figures from the two windows' totals. A measure is left out
 * when either window has nothing in its denominator, so no row compares a
 * real figure with an empty one.
 *
 * Average death percent is not here: a game in which the player lost no stock
 * stores 0, and the per-stock death percents needed to pool it are not in
 * game_stats. L-cancel rate is left out for the same reason (no attempts
 * stores 0, and attempts are not stored).
 */
export function buildCareerDrift(windowGames: number, early: CareerWindowSums, recent: CareerWindowSums): CareerDrift {
  const rows: CareerDriftRow[] = [];
  for (const m of CAREER_DRIFT_MEASURES) {
    const earlyCounts = m.counts(early);
    const recentCounts = m.counts(recent);
    if (earlyCounts[1] <= 0 || recentCounts[1] <= 0) continue;
    rows.push({
      key: m.key,
      label: m.label,
      unit: m.unit,
      better: m.better,
      early: round4(earlyCounts[0] / earlyCounts[1]),
      recent: round4(recentCounts[0] / recentCounts[1]),
      earlyCounts,
      recentCounts,
      countLabels: m.countLabels,
    });
  }
  return { windowGames, rows };
}

/**
 * Measures the Dashboard's career card may show as "then → now". Edgeguard and
 * recovery success are left to the analysis text: their per-game counters were
 * redefined in 1.11.0, so old games that were never backfilled are not
 * comparable with new ones.
 */
const CAREER_PROGRESS_KEYS: CareerDriftRow["key"][] = [
  "winRate",
  "neutralWinRate",
  "conversionRate",
  "openingsPerKill",
  "damagePerOpening",
];
/** A rate has to move at least this far (2 percentage points) to be shown as an improvement. */
export const CAREER_PROGRESS_MIN_RATE_GAIN = 0.02;
/** A plain number has to move at least this much, relative to its early value. */
export const CAREER_PROGRESS_MIN_RELATIVE_GAIN = 0.05;
/** Most improvements the career card shows. */
export const CAREER_PROGRESS_MAX_ITEMS = 3;

export interface CareerProgress {
  windowGames: number;
  /** Measures that moved in the right direction by at least the minimum, biggest relative gain first. */
  improved: CareerDriftRow[];
}

/**
 * The noticeable improvements between the first games and the latest ones.
 * Descriptive only: the two windows can differ in opponents and characters.
 * An empty list means nothing cleared the minimum, which the card says plainly.
 */
export function selectCareerProgress(drift: CareerDrift | null): CareerProgress | null {
  if (!drift) return null;
  const gain = (row: CareerDriftRow) => (row.better === "higher" ? row.recent - row.early : row.early - row.recent);
  const relative = (row: CareerDriftRow) => (row.early !== 0 ? gain(row) / Math.abs(row.early) : 0);
  const improved = drift.rows
    .filter((row) => CAREER_PROGRESS_KEYS.includes(row.key))
    .filter((row) =>
      row.unit === "pct"
        ? gain(row) >= CAREER_PROGRESS_MIN_RATE_GAIN
        : relative(row) >= CAREER_PROGRESS_MIN_RELATIVE_GAIN,
    )
    .sort((a, b) => relative(b) - relative(a))
    .slice(0, CAREER_PROGRESS_MAX_ITEMS);
  return { windowGames: drift.windowGames, improved };
}

export type CareerAnalysisResult =
  | { insufficient: true; gamesPlayed: number; minGames: number }
  | {
      insufficient?: false;
      text: string;
      /** Early-vs-recent improvements as of now, for the Dashboard's career card. Null when the record is too short. */
      progress: CareerProgress | null;
      /** Games in the database when this text was generated. */
      gamesAnalyzed: number;
      /** Games in the database now; > gamesAnalyzed means a refresh would see new games. */
      gamesNow: number;
      modelUsed: string;
      createdAt: string;
      cached: boolean;
    };
