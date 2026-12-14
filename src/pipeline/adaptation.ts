import type { GameResult, DerivedInsights, PlayerSummary } from "./types.js";
import { ratio } from "./helpers.js";
import { findPlayerIdx, matchPlayerSlot } from "./playerIdentity.js";
export { findPlayerIdx } from "./playerIdentity.js";

// ── Adaptation signals ────────────────────────────────────────────────

export function attachAdaptationSignals(games: GameResult[], target: string): void {
  if (games.length < 2) return;
  const last = games[games.length - 1]!;
  const slot = findPlayerIdx(last.gameSummary, target);
  const other = slot === 0 ? 1 : 0;
  const opponent = last.gameSummary.players[other];
  last.derivedInsights[slot].adaptationSignals = computeAdaptationSignals(games, target);
  last.derivedInsights[other].adaptationSignals = computeAdaptationSignals(games, opponent.connectCode || opponent.tag);
}

function getGrabFrequency(player: PlayerSummary): number {
  const grab = player.moveUsage.find((m) => m.move === "grab");
  const totalMoves = player.moveUsage.reduce((s, m) => s + m.count, 0);
  if (!grab || totalMoves === 0) return 0;
  return ratio(grab.count, totalMoves);
}

export function computeAdaptationSignals(
  gameResults: GameResult[],
  playerTag: string,
): DerivedInsights["adaptationSignals"] {
  if (gameResults.length < 2) return [];

  // Do not transfer a trajectory to someone else when opponents change.
  const matched: { player: PlayerSummary; insights: DerivedInsights }[] = [];
  for (const game of gameResults) {
    const slot = matchPlayerSlot(game.gameSummary, playerTag);
    if (slot === null) return [];
    matched.push({ player: game.gameSummary.players[slot], insights: game.derivedInsights[slot] });
  }

  // Extract per-game values for each metric across the full set
  type MetricExtractor = (player: PlayerSummary, insights: DerivedInsights) => number;

  const metricDefs: {
    metric: string;
    extract: MetricExtractor;
    higherIsBetter: boolean;
  }[] = [
    { metric: "neutral win rate", extract: (p) => p.neutralWinRate, higherIsBetter: true },
    { metric: "ledge option entropy", extract: (_, i) => i.afterLedgeGrab.entropy, higherIsBetter: true },
    { metric: "knockdown option entropy", extract: (_, i) => i.afterKnockdown.entropy, higherIsBetter: true },
    { metric: "shield option entropy", extract: (_, i) => i.afterShieldPressure.entropy, higherIsBetter: true },
    { metric: "L-cancel rate", extract: (p) => p.lCancelRate, higherIsBetter: true },
    { metric: "openings per kill", extract: (p) => p.openingsPerKill, higherIsBetter: false },
    { metric: "avg damage per opening", extract: (p) => p.averageDamagePerOpening, higherIsBetter: true },
    { metric: "grab frequency", extract: (p) => getGrabFrequency(p), higherIsBetter: true },
    { metric: "power shields", extract: (p) => p.powerShieldCount, higherIsBetter: true },
    { metric: "edgeguard success", extract: (p) => p.edgeguardSuccessRate, higherIsBetter: true },
    { metric: "shield pressure sequences", extract: (p) => p.shieldPressure.sequenceCount, higherIsBetter: true },
    { metric: "combo DI score", extract: (p) => p.diQuality.comboDIScore, higherIsBetter: true },
    { metric: "survival DI score", extract: (p) => p.diQuality.survivalDIScore, higherIsBetter: true },
  ];

  // Build trajectory (per-game values) for each metric
  const metrics = metricDefs.map(({ metric, extract, higherIsBetter }) => {
    const trajectory = matched.map(({ player, insights }) => extract(player, insights));
    return {
      metric,
      game1Value: trajectory[0]!,
      lastGameValue: trajectory[trajectory.length - 1]!,
      higherIsBetter,
      trajectory,
    };
  });

  const THRESHOLD = 0.03; // 3% change threshold for "stable"

  return metrics.map(({ metric, game1Value, lastGameValue, higherIsBetter, trajectory }) => {
    const delta = lastGameValue - game1Value;
    const relativeDelta = game1Value !== 0 ? Math.abs(delta / game1Value) : Math.abs(delta);

    let direction: "improving" | "declining" | "stable";
    if (relativeDelta < THRESHOLD) {
      direction = "stable";
    } else if (higherIsBetter) {
      direction = delta > 0 ? "improving" : "declining";
    } else {
      direction = delta < 0 ? "improving" : "declining";
    }

    return {
      metric,
      game1Value: Math.round(game1Value * 10000) / 10000,
      lastGameValue: Math.round(lastGameValue * 10000) / 10000,
      direction,
      trajectory: trajectory.map((v) => Math.round(v * 10000) / 10000),
    };
  });
}
