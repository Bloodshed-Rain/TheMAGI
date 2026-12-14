import type { FramesType } from "@slippi/slippi-js/node";
import type { GameFrameEvents, HabitInstance, PlayerSlot } from "./frameEvents.js";
import { STAGE_LEDGE_X } from "./helpers.js";
import { hitLabel } from "./gameEvidence.js";

export const decisionCosts = {
  ledge: "punished choices",
  tech: "punished techs",
  getup: "punished getups after missed tech",
  oos: "punished out-of-shield choices",
  block: "hits or grabs taken after the final block",
  recovery: "recoveries ending in death",
  edgeguard: "opponent returns to ledge or stage",
  whiff: "misses followed by an opposing conversion in the whiff window",
  whiffResponse: "recorded whiff opportunities without a conversion",
  opening: "completed conversions dealing under 20% without taking a stock",
  throw: "releases followed by another opposing move record within 60 frames",
  deathDI: "graded deaths with stick magnitude below the DI threshold on the last hitlag frame",
  movement: "opposing conversion starts in the next 45 frames",
} as const;

export type Family = keyof typeof decisionCosts;
export type State = Record<string, string>;
export interface Decision {
  slot: PlayerSlot;
  frame: number;
  cueFrame: number;
  family: Family;
  option: string;
  cost: boolean;
  state: State;
  damage?: number;
  stock?: boolean;
  // Only observed pre-choice values. Missing fields never imply a resource was spent.
  snapshot?: Record<string, number>;
}

export function observedOption(situation: string, option: string) {
  return situation === "ledge" && option === "ledgedash" ? "air dodge after leaving ledge" : option;
}

export function habitDecision(h: HabitInstance): Decision {
  const family = h.situation === "knockdown" ? (h.option.startsWith("tech ") ? "tech" : "getup") : h.situation;
  return {
    slot: h.playerSlot,
    family,
    frame: h.frame,
    cueFrame: h.situationFrame ?? h.frame,
    option: observedOption(h.situation, h.option),
    cost: h.punished,
    state: {
      spacing: h.pressured
        ? "opponent within 32 horizontal and 45 vertical units"
        : "opponent over 32 units away horizontally or 45 vertically",
      corner: h.cornered ? "corner zone" : "outside the corner condition",
      percent: percentBand(h.percent),
    },
    ...(h.punishDamage != null ? { damage: h.punishDamage } : {}),
    ...(h.punishTookStock != null ? { stock: h.punishTookStock } : {}),
  };
}

function percentBand(p: number) {
  return p < 40 ? "under 40%" : p < 100 ? "40 to under 100%" : "100% or more";
}

// Preserve the measured signal. A displacement is not a stick direction, and
// proximity or facing alone cannot establish that a particular move would hit.
function enrich(d: Decision, frames: FramesType, ports: [number, number], stage: number) {
  const f = d.cueFrame,
    slot = d.slot;
  const me = frames[f]?.players[ports[slot]]?.post,
    other = frames[f]?.players[ports[slot === 0 ? 1 : 0]]?.post;
  const before = frames[f - 1]?.players[ports[slot]]?.post,
    oppBefore = frames[f - 1]?.players[ports[slot === 0 ? 1 : 0]]?.post;
  if (!me || !other) return;
  const snap: Record<string, number> = {};
  for (const [prefix, p, prev] of [
    ["self", me, before],
    ["other", other, oppBefore],
  ] as const) {
    for (const k of [
      "positionX",
      "positionY",
      "percent",
      "stocksRemaining",
      "jumpsRemaining",
      "facingDirection",
    ] as const) {
      const n = p[k];
      if (n != null && Number.isFinite(n)) snap[prefix + k] = n;
    }
    if (p.positionX != null && prev?.positionX != null) snap[prefix + "dx"] = p.positionX - prev.positionX;
    if (p.positionY != null && prev?.positionY != null) snap[prefix + "dy"] = p.positionY - prev.positionY;
  }
  d.snapshot = snap;
  if (me.percent != null) d.state.percent = percentBand(me.percent);
  if (other.percent != null) d.state.opponentPercent = "opponent at " + percentBand(other.percent);
  if (me.jumpsRemaining != null && (d.family === "recovery" || d.family === "ledge"))
    d.state.jumps = me.jumpsRemaining + " jumps recorded at the cue";
  if (me.stocksRemaining != null && other.stocksRemaining != null) {
    const diff = me.stocksRemaining - other.stocksRemaining;
    d.state.stocks = diff === 0 ? "stocks even" : diff > 0 ? "ahead in stocks" : "behind in stocks";
  }
  const x = me.positionX,
    y = me.positionY,
    ox = other.positionX,
    oy = other.positionY;
  if (x == null || y == null || ox == null || oy == null) return;
  const edge = STAGE_LEDGE_X[stage];
  if (edge != null) {
    const fromEdge = edge - Math.abs(x);
    snap.horizontalEdgeDistance = fromEdge;
    d.state.edge =
      fromEdge < 0
        ? "beyond ledge X"
        : fromEdge <= 18
          ? "within 18 units inside ledge X"
          : "over 18 units inside ledge X";
  }
  const dist = Math.hypot(x - ox, y - oy);
  snap.distance = dist;
  d.state.distance =
    dist <= 18 ? "distance up to 18 units" : dist <= 40 ? "distance over 18 to 40 units" : "distance over 40 units";
  if (me.facingDirection && ox !== x)
    d.state.facing = me.facingDirection * (ox - x) > 0 ? "opponent in front" : "opponent behind";
  if (before?.positionX != null && oppBefore?.positionX != null) {
    const change = Math.abs(ox - x) - Math.abs(oppBefore.positionX - before.positionX);
    if (Math.abs(change) > 0.2) d.state.motion = change < 0 ? "horizontal gap closing" : "horizontal gap widening";
  }
}

export function collectDecisions(
  e: GameFrameEvents,
  frames: FramesType,
  ports: [number, number],
  stage: number,
): Decision[] {
  const rows = e.habits.map(habitDecision);
  const last = e.lastRecordedFrame ?? -Infinity;
  const boundary = (from: number, end: number) =>
    end > last || e.stocks.some((s) => s.died && s.endFrame != null && s.endFrame >= from && s.endFrame <= end);
  for (const d of rows) {
    if (d.family === "ledge") {
      const span = e.recoverySpans.find(
        (s) => s.playerSlot === d.slot && s.landing === "ledge" && s.endFrame === d.cueFrame,
      );
      if (span) d.state.launch = "recovery began " + span.launchQuadrant;
    }
  }
  for (const s of e.recoverySpans) {
    const launch = s.startY < 0 ? "recovery started below stage height" : "recovery started at or above stage height";
    const base = { frame: s.startFrame, cueFrame: s.startFrame };
    rows.push({
      ...base,
      slot: s.playerSlot,
      family: "recovery",
      option: s.route ? s.route + " route" : "no classified route",
      state: { launch },
      cost: s.landing === "death",
      stock: s.landing === "death",
    });
    rows.push({
      ...base,
      slot: s.playerSlot === 0 ? 1 : 0,
      family: "edgeguard",
      option: "deepest position: " + s.edgeguarderDepth,
      state: { launch },
      cost: s.landing !== "death",
    });
  }
  for (const b of e.shieldBlocks)
    if (b.stringFinal && b.choice && b.defenderActionableFrame != null && b.grade !== "unknown") {
      rows.push({
        slot: b.defenderSlot,
        frame: b.defenderActionableFrame,
        cueFrame: b.blockFrame,
        family: "block",
        option: b.choice,
        state: { blocked: "blocked " + b.attackLabel },
        cost: b.gotHit,
      });
    }
  for (const w of e.whiffs)
    if (w.opportunity) {
      rows.push({
        slot: w.whifferSlot,
        frame: w.startFrame,
        cueFrame: w.startFrame - 1,
        family: "whiff",
        option: w.attackLabel,
        state: {},
        cost: w.punished,
      });
      const slot = w.whifferSlot === 0 ? 1 : 0;
      rows.push({
        slot,
        frame: w.startFrame,
        cueFrame: w.startFrame,
        family: "whiffResponse",
        option:
          w.reactionDelay == null
            ? "no recorded attack in scan"
            : w.reactionDelay <= 20
              ? "attack entry within 20 frames"
              : "later attack entry",
        state: { miss: "opponent missed " + w.attackLabel },
        cost: !w.punished,
      });
    }
  for (const c of e.conversions)
    if (c.endFrame != null && c.moves[0]) {
      rows.push({
        slot: c.attackerSlot,
        frame: c.startFrame,
        cueFrame: c.startFrame - 1,
        family: "opening",
        option: hitLabel(e, c.attackerSlot, c.moves[0]),
        state: { victim: "victim " + percentBand(c.startPercent) },
        cost: !c.didKill && c.damage < 20,
      });
    }
  // The denominator is graded deaths only. Survivors do not have this
  // detector's sample, so this cannot estimate a survival probability.
  for (const s of e.stocks) {
    if (
      !s.died ||
      s.finalHitFrame == null ||
      s.diStickX == null ||
      s.diStickY == null ||
      !s.verdict ||
      !["NO_DI", "WRONG_DI", "OK_DI", "GOOD_DI"].includes(s.verdict)
    )
      continue;
    rows.push({
      slot: s.victimSlot,
      frame: s.finalHitFrame,
      cueFrame: s.finalHitFrame - 1,
      family: "deathDI",
      option: "final stick sample",
      state: {},
      cost: s.verdict === "NO_DI",
    });
  }
  for (const t of e.throwDI) {
    if (boundary(t.frame, t.frame + 60)) continue;
    const follow = e.conversions.some(
      (c) => c.attackerSlot !== t.victimSlot && c.moves.some((m) => m.frame > t.frame && m.frame <= t.frame + 60),
    );
    rows.push({
      slot: t.victimSlot,
      frame: t.frame,
      cueFrame: t.frame - 1,
      family: "throw",
      option: t.noDI
        ? "stick below threshold"
        : "release stick " +
          ["forward", "up-forward", "up", "up-back", "back", "down-back", "down", "down-forward"][t.sector] +
          " relative to thrower",
      state: { direction: t.throwDirection + " throw" },
      cost: follow,
    });
  }
  // A concrete multi-step motif. Start after a measured miss, require a
  // retreat dash and use the NEXT dash only. No missing dash is a "wait".
  for (const slot of [0, 1] as const) {
    const dashes = (e.dashes ?? []).filter((x) => x[1] === slot);
    let until = -Infinity;
    for (const w of e.whiffs) {
      if (w.whifferSlot !== slot || w.startFrame <= until) continue;
      const i = dashes.findIndex(([f]) => f >= w.vulnerableEndFrame && f <= w.vulnerableEndFrame + 45);
      const retreat = dashes[i],
        next = dashes[i + 1];
      if (!retreat || retreat[2] !== "dash away from opponent" || !next || next[0] - retreat[0] > 45) continue;
      const f = next[0];
      if (
        boundary(w.startFrame, f + 45) ||
        e.conversions.some((c) => c.startFrame >= w.startFrame && c.startFrame <= f)
      )
        continue;
      rows.push({
        slot,
        frame: f,
        cueFrame: retreat[0],
        family: "movement",
        option: next[2],
        state: { miss: "missed " + w.attackLabel },
        cost: e.conversions.some((c) => c.attackerSlot !== slot && c.startFrame > f && c.startFrame <= f + 45),
      });
      until = f + 45;
    }
  }
  for (const row of rows) enrich(row, frames, ports, stage);
  return rows.sort((a, b) => a.frame - b.frame);
}
