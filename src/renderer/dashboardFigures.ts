// Figures behind the Dashboard's "Last 20 games" strip. Pure, so the window
// arithmetic and the wording of each change can be tested without the page.

/** Games in the Dashboard's form window, and in the window it is compared against. */
export const DASHBOARD_FORM_WINDOW = 20;

export type ChangeTone = "good" | "bad" | "neutral";

export interface WindowComparison {
  /** Mean over the newest window; null when no game in it has the figure. */
  current: number | null;
  /** Mean over the window before it; null unless that window is full. */
  previous: number | null;
  /** The newest window's values, oldest first, for a sparkline. */
  series: number[];
}

function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

function measured(values: Array<number | null | undefined>): number[] {
  return values.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
}

/**
 * Compare the newest `window` games with the `window` games before them.
 * `valuesNewestFirst` holds one value per game; a game without the figure is
 * left out of its window's mean instead of counting as zero. The earlier
 * window is only used when all `window` of its games exist, so a change is
 * never measured against a handful of games.
 */
export function compareWindows(
  valuesNewestFirst: Array<number | null | undefined>,
  window: number = DASHBOARD_FORM_WINDOW,
): WindowComparison {
  const recent = valuesNewestFirst.slice(0, window);
  const earlier = valuesNewestFirst.slice(window, window * 2);
  const recentMeasured = measured(recent);
  return {
    current: mean(recentMeasured),
    previous: earlier.length === window ? mean(measured(earlier)) : null,
    series: measured([...recent].reverse()),
  };
}

export interface ChangeLabel {
  label: string;
  tone: ChangeTone;
}

/**
 * Words for the change between two windows. `unit` "rate" takes fractions
 * (0.446) and reports percentage points; "number" reports the plain difference.
 * A change that rounds to 0.0 reads as level, so the label never contradicts
 * the figures printed beside it.
 */
export function describeChange(
  comparison: Pick<WindowComparison, "current" | "previous">,
  unit: "rate" | "number",
  window: number = DASHBOARD_FORM_WINDOW,
): ChangeLabel {
  const { current, previous } = comparison;
  if (current == null) return { label: "Not measured in these games", tone: "neutral" };
  if (previous == null) return { label: `No earlier ${window} games to compare`, tone: "neutral" };
  const delta = unit === "rate" ? (current - previous) * 100 : current - previous;
  const magnitude = Math.abs(delta).toFixed(1);
  if (magnitude === "0.0") return { label: `Level with the ${window} before`, tone: "neutral" };
  const up = delta > 0;
  const amount = unit === "rate" ? `${magnitude} ${magnitude === "1.0" ? "point" : "points"}` : magnitude;
  return { label: `${up ? "▲ Up" : "▼ Down"} ${amount}`, tone: up ? "good" : "bad" };
}
