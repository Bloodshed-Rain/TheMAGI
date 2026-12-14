import { findingPlan, taskContract } from "./coachingContract.js";
import { measureTarget } from "./coachingDevelopment.js";
import { groupBy, type Moment } from "./pipeline/decisionHistory.js";
import { mineInsights, type CoachingKind, type Finding } from "./pipeline/insightMiner.js";

export interface EvaluationCase {
  kind: CoachingKind;
  systemPrompt: string;
  userPrompt: string;
  moments: Moment[];
  history?: { goal: string; previouslySeen: string[] };
}

// Reproducible offline ablations. Keep the evaluation games entirely outside
// discovery, model selection, player memory and the internal validation split.
// Callers may take the input pairs into a blinded human evaluation. This
// routine never contacts a provider or writes to a player's live profile.
export function evaluationArms(input: EvaluationCase) {
  const games = [
    ...groupBy(
      input.moments.filter((m) => m.date),
      (m) => m.date,
    ).keys(),
  ].sort();
  const split = games.length >= 4 ? games[Math.floor(games.length * 0.75)]! : null;
  const discovery = input.moments.filter((m) => m.date && (!split || m.date < split));
  const future = split ? input.moments.filter((m) => m.date >= split) : [];
  const dates = games.filter((d) => !split || d < split);
  const heldFrom = dates.length >= 8 ? dates[Math.floor(dates.length * 0.75)]! : "";
  const started = dates.at(-1) ?? "";
  const options = { kind: input.kind, heldFrom };
  const plain = mineInsights(discovery, { ...options, estimateValues: false });
  const personal = mineInsights(discovery, { ...options, ...input.history, estimateValues: false });
  const full = mineInsights(discovery, { ...options, ...input.history });
  const variants = [undefined, undefined, plain, personal, full] as const;
  return variants.map((findings, i) => {
    const f = findings?.[0];
    const packet = findings ? findingPlan(findings, "") : null;
    return {
      arm: "T" + i,
      systemPrompt: i === 0 ? input.systemPrompt : input.systemPrompt + "\n" + taskContract(input.kind),
      userPrompt:
        input.userPrompt +
        (packet ? "\n" + JSON.stringify(packet) : "") +
        (i >= 3 ? "\n" + JSON.stringify(input.history ?? {}) : ""),
      evidence: f ? scoreEvidence(f, discovery) : null,
      heldOutOpportunities: future.length,
      followup: f?.canTrain && future.length ? measureTarget({ finding: f, started }, future) : null,
    };
  });
}

// These checks establish provenance and measurability only. Insightfulness,
// mechanical correctness of prose and real-world transfer need separate review.
export function scoreEvidence(f: Finding, moments: Moment[]) {
  const cited = [...f.examples, ...f.comparisonExamples];
  return {
    id: f.id,
    confidence: f.confidence,
    comparison: f.comparison,
    everyExampleGrounded:
      cited.length > 0 &&
      cited.every((e) =>
        moments.some(
          (m) =>
            m.game === e.game &&
            m.date === e.date &&
            m.frame === e.frame &&
            m.cueFrame === e.cueFrame &&
            m.option === e.option &&
            m.cost === e.cost,
        ),
      ),
    conditional: Object.keys(f.situation.conditions).length > 0 || f.situation.family === "movement",
    hasAlternative: !!f.alternative,
    hasControl: f.observation.comparison.n > 0,
    hasOppositeOutcome: cited.some((m) => !m.cost),
    hasMeasurement: f.review.opportunities > 0 && !!f.review.guardrail,
    hasMatchedEstimate: !!f.value,
    hasLongitudinalEvidence: !!f.times,
  };
}
