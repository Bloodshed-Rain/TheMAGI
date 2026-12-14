import type Database from "better-sqlite3";
import { archiveStudy, type StudySource } from "./coachingArchive.js";
import {
  count,
  decisionHistory,
  example,
  frequency,
  groupBy,
  isoDate,
  matches,
  rate,
  type Moment,
} from "./pipeline/decisionHistory.js";
import { mineInsights, REVIEW_WINDOW, type Finding } from "./pipeline/insightMiner.js";

export type Preferences = { name: string; goal: string; tone: "direct" | "encouraging" | "technical" };
type Target = { finding: Finding; started: string };
interface Development {
  preferences: Preferences;
  active: Target | null;
  suggestions: Finding[];
  review?: Finding | undefined;
  through: string;
  past: ReturnType<typeof measureTarget>[];
}

export function loadDevelopment(db: Database.Database, player: string): Development {
  const row = db.prepare("SELECT data FROM coaching_development WHERE player=?").get(player) as
    | { data: string }
    | undefined;
  return row
    ? JSON.parse(row.data)
    : { preferences: { name: "", goal: "", tone: "direct" }, active: null, suggestions: [], through: "", past: [] };
}
function persist(db: Database.Database, player: string, data: Development) {
  if (!player || !player.includes("#")) return;
  db.prepare("INSERT OR REPLACE INTO coaching_development(player,data) VALUES(?,?)").run(player, JSON.stringify(data));
}

export function measureTarget(target: Target, observed: Moment[]) {
  const { finding: f, started } = target;
  const later = observed
    .filter((m) => m.date > started && matches(m, f.situation))
    .sort((a, b) => a.date.localeCompare(b.date) || (a.replayId ?? 0) - (b.replayId ?? 0) || a.frame - b.frame)
    .slice(0, REVIEW_WINDOW);
  const before = f.observation.allOptions,
    now = frequency(later, f.option);
  const guardrail =
    now.n < REVIEW_WINDOW
      ? "collecting"
      : rate(now) < rate(before)
        ? "lower observed cost"
        : rate(now) > rate(before)
          ? "higher observed cost"
          : "unchanged cost";
  const status =
    now.n < REVIEW_WINDOW
      ? "collecting"
      : now.uses / now.n >= before.uses / before.n
        ? "original choice share did not fall"
        : guardrail === "lower observed cost"
          ? "both measures fell"
          : "choice share fell without a lower overall cost";
  return {
    id: f.id,
    cue: f.cue,
    option: f.option,
    alternative: f.alternative,
    metric: f.review.guardrail,
    started,
    through: later.at(-1)?.date ?? null,
    reviewWindow: REVIEW_WINDOW,
    before,
    now,
    guardrail,
    status,
    byOption: [...groupBy(later, (m) => m.option)].map(([option, rows]) => ({ option, ...count(rows) })),
    examples: later.slice(-2).map(example),
  };
}

export function currentProgress(db: Database.Database, player: string, active: Target | null) {
  if (!active) return null;
  const rows: Moment[] = [];
  for (const tape of archiveStudy(db, "career", "", { player, after: active.started }).tapes()) {
    if (tape.matchup !== active.finding.situation.matchup) continue;
    rows.push(...decisionHistory(tape).filter((m) => matches(m, active.finding.situation)));
    if (rows.length >= REVIEW_WINDOW) break;
  }
  return measureTarget(active, rows);
}

export function developmentContext(db: Database.Database, player: string) {
  const data = loadDevelopment(db, player);
  return {
    preferences: data.preferences,
    active: currentProgress(db, player, data.active),
    priorReviews: data.past.slice(0, 3),
    previousSuggestions: data.suggestions.slice(0, 3).map((f) => ({
      id: f.id,
      cue: f.cue,
      option: f.option,
      through: data.through,
      confidence: f.confidence,
      suggestedExperiment: f.experiment,
      examples: f.examples.slice(0, 1),
    })),
  };
}

function start(data: Development, f: Finding) {
  const now = new Date().toISOString();
  data.active = { finding: f, started: now > data.through ? now : data.through };
}

// Never move the intervention date forward on refresh. A completed or
// abandoned trial is retained with the exact counts used for its assessment.
export function rememberFindings(db: Database.Database, player: string, findings: Finding[], through: string) {
  if (!player || !through) return;
  const data = loadDevelopment(db, player);
  if (through < data.through) return;
  data.through = through;
  data.suggestions = findings.filter((f) => f.canTrain).slice(0, 4);
  data.review = findings.find(
    (f) =>
      f.observation.contextImbalance &&
      f.alternative &&
      !f.canTrain &&
      ["ledge", "getup", "tech", "movement", "oos"].includes(f.situation.family),
  );
  const first = data.suggestions[0];
  if (first && !data.active && first.confidence !== "exploratory" && !data.past.some((p) => p.id === first.id))
    start(data, first);
  persist(db, player, data);
}

export type DevelopmentAction =
  | { type: "select"; id: string }
  | { type: "preferences"; value: Preferences }
  | { type: "finish" }
  | { type: "discover" };

export async function trainingView(
  db: Database.Database,
  player: string,
  action?: DevelopmentAction,
  source?: StudySource,
) {
  if (!player || !player.includes("#")) return null;
  let data = loadDevelopment(db, player);
  if (action?.type === "discover") {
    const study = source ?? archiveStudy(db, "career", "", { player });
    const moments: Moment[] = [],
      dates: string[] = [];
    let i = 0;
    for (const tape of study.tapes()) {
      if (tape.player !== player) continue;
      const date = isoDate(tape.date);
      if (date) dates.push(date);
      moments.push(...decisionHistory(tape));
      if (++i % 48 === 0) await new Promise<void>((resolve) => setImmediate(resolve));
    }
    dates.sort();
    const cutoff = dates.length >= 8 ? dates[Math.floor(dates.length * 0.75)]! : "";
    const findings = mineInsights(moments, {
      kind: "career",
      practice: true,
      heldFrom: cutoff && cutoff !== dates[0] ? cutoff : "",
      goal: data.preferences.goal,
      previouslySeen: data.past.map((p) => p.id),
    });
    rememberFindings(db, player, findings, dates.at(-1) ?? "");
    data = loadDevelopment(db, player);
  } else if (action?.type === "preferences") {
    const { name, goal, tone } = action.value;
    if (typeof name !== "string" || typeof goal !== "string" || !["direct", "technical", "encouraging"].includes(tone))
      throw new Error("Invalid coaching preferences");
    data.preferences = { name: name.trim().slice(0, 40), goal: goal.trim().slice(0, 240), tone };
    persist(db, player, data);
  } else if (action?.type === "select" || action?.type === "finish") {
    const selected = action.type === "select" ? data.suggestions.find((f) => f.id === action.id) : null;
    if (action.type === "select" && !selected) throw new Error("This target is no longer available. Refresh Practice.");
    if (data.active && selected?.id !== data.active.finding.id) {
      const progress = currentProgress(db, player, data.active)!;
      data.past = [progress, ...data.past].slice(0, 12);
      data.active = null;
    }
    if (selected && !data.active) start(data, selected);
    persist(db, player, data);
  }
  return { ...data, progress: currentProgress(db, player, data.active) };
}

export type TrainingView = NonNullable<Awaited<ReturnType<typeof trainingView>>> & {
  coverage?: import("./backfill.js").BackfillProgress;
};
