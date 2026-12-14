import { groupBy, matches, rate, count, type Moment, type Situation } from "./decisionHistory.js";

// Local adapter boundary only. The replay archive contains neither a
// representative sample nor verified skill brackets. An opponent list is
// never an implicit peer population.
export interface PeerPopulation {
  representativenessReviewed: boolean;
  source: string;
  bracketByPlayer: ReadonlyMap<string, string>;
  decisions: Moment[];
}

export function peerComparison(population: PeerPopulation | undefined, player: string, s: Situation, option: string) {
  if (!population?.representativenessReviewed || !population.source.trim() || !player || s.slot !== 0) return;
  const bracket = population.bracketByPlayer.get(player);
  if (!bracket || !Object.keys(s.conditions).length) return;
  const peers = groupBy(
    population.decisions.filter(
      (m) =>
        m.player &&
        m.player !== player &&
        population.bracketByPlayer.get(m.player) === bracket &&
        matches(m, s) &&
        m.option === option,
    ),
    (m) => m.player,
  );
  // Weight players equally so one prolific participant cannot define "normal".
  const rates = [...peers.values()]
    .filter((ms) => ms.length >= 10 && new Set(ms.map((m) => m.date).filter(Boolean)).size >= 3)
    .map((ms) => rate(count(ms)));
  if (rates.length < 30) return;
  return {
    source: population.source,
    bracket,
    players: rates.length,
    meanPlayerCostPer100: Math.round((100 * rates.reduce((s, v) => s + v, 0)) / rates.length),
  };
}
