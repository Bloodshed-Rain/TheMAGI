import type { MotionStyle } from "framer-motion";

/** Inline vars consumed by color-mix(...) accents and the radar. */
export function accentVars(color: string, glowColor: string): MotionStyle {
  return { "--char-color": color, "--char-glow": glowColor, "--radar-accent": color } as MotionStyle;
}

/** "62%" with a fixed guard for empty denominators. */
export function pct(num: number, den: number, digits = 0): string {
  if (den <= 0) return "—";
  return `${((num / den) * 100).toFixed(digits)}%`;
}

/** "12 of 52": every rate on the character page shows the counts behind it. */
export function countOf(num: number, den: number): string {
  return `${num.toLocaleString("en-US")} of ${den.toLocaleString("en-US")}`;
}

/** "9f" / "9.5f". 60 frames is one second. */
export function frames(value: number | null): string {
  if (value === null) return "—";
  return Number.isInteger(value) ? `${value}f` : `${value.toFixed(1)}f`;
}

function sentenceCase(value: string): string {
  const spaced = value.replace(/[_-]+/g, " ").trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

// Move names as the pipeline writes them: attackStateLabel (frameEvents.ts) for
// attack instances, moveIdToName (helpers.ts) for conversion and kill moves.
const MOVE_LABELS: Record<string, string> = {
  jab: "Jab",
  "rapid jab": "Rapid jab",
  "dash attack": "Dash attack",
  ftilt: "Forward tilt",
  utilt: "Up tilt",
  dtilt: "Down tilt",
  fsmash: "Forward smash",
  usmash: "Up smash",
  dsmash: "Down smash",
  nair: "Neutral air",
  fair: "Forward air",
  bair: "Back air",
  uair: "Up air",
  dair: "Down air",
  "neutral b": "Neutral special",
  "side b": "Side special",
  "up b": "Up special",
  "down b": "Down special",
  fthrow: "Forward throw",
  bthrow: "Back throw",
  uthrow: "Up throw",
  dthrow: "Down throw",
  grab: "Grab",
  pummel: "Pummel",
  special: "Special move",
  projectile: "Projectile",
  "getup attack": "Getup attack",
  "ledge attack": "Ledge attack",
  misc: "Other",
  other: "Other attack",
};

/** A move name for display. An unknown name is shown as stored, in sentence case. */
export function moveLabel(value: string): string {
  return MOVE_LABELS[value.toLowerCase()] ?? sentenceCase(value);
}

const SITUATION_LABELS: Record<string, string> = {
  knockdown: "Knocked down",
  ledge: "On the ledge",
  oos: "In shield",
};

export function situationLabel(value: string): string {
  return SITUATION_LABELS[value] ?? sentenceCase(value);
}

/** What one recorded instance of a situation is called, for "34 knockdowns". */
export function situationCount(value: string, n: number): string {
  const count = n.toLocaleString("en-US");
  if (value === "knockdown") return `${count} ${n === 1 ? "knockdown" : "knockdowns"}`;
  return `${count} ${n === 1 ? "time" : "times"}`;
}

/**
 * A habit option for display. The names are the pipeline's own (frameEvents.ts)
 * and are kept as written: "tech roll forward" is forward relative to the
 * character, which is not the same as toward the opponent, so it is not renamed.
 */
export function optionLabel(value: string): string {
  return sentenceCase(value.replace(/\bOOS\b/g, "out of shield"));
}

const ROUTE_LABELS: Record<string, string> = { high: "High", mid: "Mid", low: "Low" };

export function routeLabel(value: string): string {
  return ROUTE_LABELS[value] ?? sentenceCase(value);
}

const DEPTH_LABELS: Record<string, string> = {
  onstage: "Stayed on stage",
  ledge: "Went to the ledge",
  shallow: "Just off stage",
  deep: "Deep",
};

export function depthLabel(value: string): string {
  return DEPTH_LABELS[value] ?? sentenceCase(value);
}

const VERDICT_LABELS: Record<string, string> = {
  NO_DI: "No DI",
  WRONG_DI: "Bad DI",
  OK_DI: "OK DI",
  GOOD_DI: "Good DI",
  FAILED_RECOVERY: "Failed recovery",
  SD: "SD",
  UNKNOWN: "Not measured",
};

export function verdictLabel(value: string): string {
  return VERDICT_LABELS[value] ?? sentenceCase(value.toLowerCase());
}

// Grades as shieldEvents.ts assigns them. "correct-hold" covers any choice that
// did not commit to a punish (hold, roll, jump, spot dodge), not only holding shield.
const GRADE_LABELS: Record<string, string> = {
  "punish-taken": "Punished out of shield",
  "punish-missed": "Missed the punish",
  "unsafe-challenge": "Acted too early, got hit",
  "correct-hold": "Did not challenge, right call",
  pressured: "Blocked mid-string",
  neutral: "No clear punish",
  unknown: "Gap not measured",
};

export function gradeLabel(value: string): string {
  return GRADE_LABELS[value] ?? sentenceCase(value);
}

export function directionLabel(value: string): string {
  const labels: Record<string, string> = { up: "Top", down: "Bottom", left: "Left", right: "Right" };
  return labels[value] ?? sentenceCase(value);
}

/** Sort rows by a preferred key order, unknown keys appended in given order. */
export function orderBy<T>(rows: T[], key: (row: T) => string, preferred: readonly string[]): T[] {
  const rank = new Map(preferred.map((k, i) => [k, i]));
  return [...rows].sort((a, b) => (rank.get(key(a)) ?? preferred.length) - (rank.get(key(b)) ?? preferred.length));
}

export function fmtDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${s % 60}s`;
}

/** Compact relative-time caption ("just now", "14m ago", "3h ago", "6d ago"). */
export function relTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return iso;
  const mins = Math.floor((Date.now() - then) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(then).toLocaleDateString();
}
