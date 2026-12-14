import type { Decision, Family, State } from "./decisionEvents.js";
import type { ReplayTape } from "./replayInvestigation.js";
import { frameToTimestamp } from "./helpers.js";

export interface Moment extends Omit<Decision, "snapshot"> {
  game: string;
  replayId?: number;
  date: string;
  player: string;
  opponent: string;
  matchup: string;
  stage: string;
}

export function isoDate(date: string | null) {
  const ms = date ? Date.parse(date) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : "";
}

/** Exact event order, within one stock. Never interpret a missing response as waiting.
 * Prior outcome is only visible once the preceding punish window has closed. */
export function decisionHistory(tape: ReplayTape): Moment[] {
  const out: Moment[] = [];
  const last = new Map<string, Decision>();
  const date = isoDate(tape.date);
  const deaths = tape.events.filter(([, label]) => label === "stock loss").map(([f]) => f);
  const ordered = [...(tape.decisions ?? [])].sort((a, b) => a.cueFrame - b.cueFrame || a.frame - b.frame);
  let cursor = 0;
  for (const d of ordered) {
    const state = { ...d.state };
    const key = d.slot + "/" + d.family;
    const prev = last.get(key);
    const boundary = deaths.some((f) => f === d.cueFrame || (prev && f >= prev.frame && f <= d.cueFrame));
    if (prev && prev.frame < d.cueFrame && !boundary) {
      state.previous = "previous " + d.family + " choice was " + prev.option;
      // 150-frame option scan cap, plus the post-option window.
      if (["ledge", "tech", "getup", "oos"].includes(d.family) && d.cueFrame - prev.frame > 170) {
        state.feedback = state.previous + (prev.cost ? " and was punished" : " and was not punished");
      }
    }
    last.set(key, d);
    while (cursor < tape.events.length && tape.events[cursor]![0] < d.cueFrame) cursor++;
    if (tape.movement && d.snapshot && !deaths.includes(d.cueFrame)) {
      const chain: string[] = [];
      for (let i = cursor - 1; i >= 0 && chain.length < 2; i--) {
        const [f, event] = tape.events[i]!;
        if (d.cueFrame - f > 90 || event === "stock loss" || tape.events[i - 1]?.[0] === f) break;
        chain.unshift(event);
      }
      if (chain.length) state.prior = chain.at(-1)!;
      if (chain.length === 2) state.sequence = chain.join(" → ");
    }
    state.stage = tape.stage;
    const { snapshot: _, ...row } = d;
    out.push({
      ...row,
      state,
      game: tape.label,
      date,
      player: tape.player ?? "",
      opponent: tape.opponent ?? "",
      stage: tape.stage,
      matchup: tape.matchup,
      ...(tape.replayId == null ? {} : { replayId: tape.replayId }),
    });
  }
  return out;
}

export interface Situation {
  matchup: string;
  family: Family;
  slot: 0 | 1;
  conditions: State;
}

export function matches(m: Moment, s: Situation) {
  return (
    m.slot === s.slot &&
    m.matchup === s.matchup &&
    m.family === s.family &&
    Object.entries(s.conditions).every(([key, v]) => m.state[key] === v)
  );
}

export function example(m: Moment) {
  const marker = m.replayId != null ? "{{clip:" + m.replayId + ":" + m.cueFrame + "}}" : "";
  return {
    game: m.game,
    date: m.date,
    stage: m.stage,
    at: frameToTimestamp(m.cueFrame),
    cueFrame: m.cueFrame,
    frame: m.frame,
    option: m.option,
    cost: m.cost,
    marker,
    ...(m.replayId == null ? {} : { replayId: m.replayId }),
  };
}

export function count(rows: Moment[]) {
  return { n: rows.length, costs: rows.reduce((n, m) => n + Number(m.cost), 0) };
}

export function frequency(rows: Moment[], option: string) {
  return { ...count(rows), uses: rows.reduce((n, m) => n + Number(m.option === option), 0) };
}

export const rate = (c: { n: number; costs: number }) => c.costs / c.n;

export function gameKey(m: Moment) {
  return m.date + "|" + m.game;
}

export function groupBy<T>(items: T[], key: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const id = key(item),
      list = groups.get(id);
    if (list) list.push(item);
    else groups.set(id, [item]);
  }
  return groups;
}

// Consecutive, non-overlapping blocks of opportunities, keeping games intact.
// Dates and denominators are part of the finding. A shift in the sample is
// descriptive, never a diagnosis of fatigue or learning.
export function trajectory(rows: Moment[], option: string) {
  const sorted = rows.filter((m) => m.date).sort((a, b) => a.date.localeCompare(b.date) || a.frame - b.frame);
  const games = [...groupBy(sorted, (m) => m.date).values()];
  if (games.length < 6 || sorted.length < 24) return;
  const blocks: Moment[][] = [];
  let block: Moment[] = [];
  for (const game of games) {
    block.push(...game);
    if (block.length >= 8 && block[0]!.date !== block.at(-1)!.date) {
      blocks.push(block);
      block = [];
    }
  }
  if (blocks.length) blocks.at(-1)!.push(...block);
  if (blocks.length < 3) return;
  const windows = blocks.map((b) => ({ from: b[0]!.date, through: b.at(-1)!.date, ...frequency(b, option) }));
  const recent = windows.at(-1)!,
    prior = windows.at(-2)!;
  const high = windows.slice(0, -2).reduce((a, b) => (rate(a) > rate(b) ? a : b));
  let change = 1;
  for (let i = 2; i < windows.length; i++)
    if (
      Math.abs(rate(windows[i]!) - rate(windows[i - 1]!)) >
      Math.abs(rate(windows[change]!) - rate(windows[change - 1]!))
    )
      change = i;
  const delta = rate(recent) - rate(prior);
  const direction =
    delta >= 0.2 && rate(high) - rate(prior) >= 0.2
      ? "cost rebounded"
      : delta <= -0.2
        ? "recent cost lower"
        : delta >= 0.2
          ? "recent cost higher"
          : Math.abs(delta) <= 0.08 && Math.abs(rate(prior) - rate(windows.at(-3)!)) <= 0.08
            ? "flat across latest three blocks"
            : "mixed";
  return {
    direction,
    largestAdjacentShift: windows.slice(change - 1, change + 1),
    recent: windows.slice(-3),
    earlierHigh: high,
  };
}

/** A stratified empirical Bayes risk model. Estimate the observed option
 * and comparator in the SAME distribution of shared cells, shrinking sparse
 * cells toward the pooled cost rate. No extrapolation into unsupported cells. */
export function matchedValue(rows: Moment[], option: string, other: string) {
  const cells = groupBy(
    rows.filter(
      (m) =>
        (m.option === option || m.option === other) &&
        m.state.percent &&
        (m.state.distance || m.state.spacing) &&
        m.stage,
    ),
    (m) =>
      JSON.stringify([
        m.matchup,
        m.stage,
        m.state.percent,
        m.state.distance ?? m.state.spacing,
        m.state.facing,
        m.state.opponentPercent,
        m.state.stocks,
        m.state.direction,
        m.state.launch,
        m.state.edge,
      ]),
  );
  const supported = [];
  for (const cell of cells.values()) {
    const a = count(cell.filter((m) => m.option === option)),
      b = count(cell.filter((m) => m.option === other));
    if (a.n && b.n) supported.push({ a, b, weight: Math.min(a.n, b.n) });
  }
  const weight = supported.reduce((n, s) => n + s.weight, 0);
  if (weight < 5) return;
  let a = 0,
    b = 0;
  for (const s of supported) {
    const prior = (s.a.costs + s.b.costs + 1) / (s.a.n + s.b.n + 2);
    a += (s.weight * (s.a.costs + 4 * prior)) / (s.a.n + 4);
    b += (s.weight * (s.b.costs + 4 * prior)) / (s.b.n + 4);
  }
  return {
    sharedCells: supported.length,
    overlapWeight: weight,
    estimatedCostPer100: Math.round((100 * a) / weight),
    alternativePer100: Math.round((100 * b) / weight),
    gapPer100: Math.round((100 * (a - b)) / weight),
  };
}
