// Play Mode's Recent form module: the last games against the games before
// them. Pure module, so the window and the OBS sidebar overlay print the same
// rows from the same numbers (db.ts getPerformanceHub).

/** The part of db.ts's PerformanceHub this module reads. */
export interface PlayRecentFormSource {
  sample: { currentGames: number; baselineGames: number };
  metrics: readonly { key: string; label: string; current: number; baseline: number | null }[];
}

export interface PlayRecentFormRow {
  key: string;
  label: string;
  value: string;
  /** The same measure over the games before, or null while there are too few of them. */
  previous: string | null;
}

export interface PlayRecentFormView {
  /** "Last 10 games vs the previous 10". */
  caption: string;
  rows: PlayRecentFormRow[];
}

/** The four measures the module shows, in the order the hub lists them. */
export const PLAY_RECENT_FORM_KEYS: readonly string[] = [
  "neutralWinRate",
  "lCancelRate",
  "avgDamagePerOpening",
  "openingsPerKill",
];
const RATE_KEYS = new Set(["neutralWinRate", "lCancelRate"]);

/** Null when no games are on record yet. */
export function playRecentFormView(hub: PlayRecentFormSource | null | undefined): PlayRecentFormView | null {
  if (!hub?.sample.currentGames) return null;
  const { currentGames, baselineGames } = hub.sample;
  return {
    caption: `Last ${currentGames} games${baselineGames ? ` vs the previous ${baselineGames}` : " · baseline pending"}`,
    rows: hub.metrics
      .filter((metric) => PLAY_RECENT_FORM_KEYS.includes(metric.key))
      .map((metric) => {
        const format = (value: number) =>
          RATE_KEYS.has(metric.key) ? `${(value * 100).toFixed(1)}%` : value.toFixed(1);
        return {
          key: metric.key,
          label: metric.label,
          value: format(metric.current),
          previous: metric.baseline == null ? null : format(metric.baseline),
        };
      }),
  };
}
