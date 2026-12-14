import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Crosshair, Play } from "lucide-react";
import type { DevelopmentAction, Preferences, TrainingView } from "../../coachingDevelopment";
import { Card } from "./ui/Card";

type Choice = TrainingView["suggestions"][number];
type Progress = NonNullable<TrainingView["progress"]>;

function ratio(a: number, n: number) {
  return n ? a + " / " + n + " (" + Math.round((100 * a) / n) + "%)" : "—";
}

function Review({ progress: p }: { progress: Progress }) {
  const { before: b, now: n } = p;
  return (
    <div className="focus-results" aria-live="polite">
      <div className="focus-header">
        <strong>
          {n.n} of {p.reviewWindow} matching decisions
        </strong>
        <span className="mono">Since {new Date(p.started).toLocaleDateString()}</span>
      </div>
      <progress value={n.n} max={p.reviewWindow} aria-label="Matching decisions reviewed" />
      <table>
        <thead>
          <tr>
            <th>Measure</th>
            <th>Before</th>
            <th>Since starting</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th>{p.option} share</th>
            <td>{ratio(b.uses, b.n)}</td>
            <td>{ratio(n.uses, n.n)}</td>
          </tr>
          <tr>
            <th>{p.metric}</th>
            <td>{ratio(b.costs, b.n)}</td>
            <td>{ratio(n.costs, n.n)}</td>
          </tr>
        </tbody>
      </table>
      {p.status === "collecting" ? (
        <p>
          Watch both numbers. If you switch options and still get caught just as often, the experiment needs another
          look.
        </p>
      ) : (
        <p className={p.status === "both measures fell" ? "focus-lower" : "focus-review"}>
          Review complete · {p.status}. Overall result · {p.guardrail}.
        </p>
      )}
      {!!p.byOption.length && (
        <details>
          <summary>Outcomes by choice</summary>
          {p.byOption.map((row) => (
            <p key={row.option}>
              {row.option} · {row.costs} of {row.n}
            </p>
          ))}
        </details>
      )}
    </div>
  );
}

function ReviewQuestion({ finding: f, compact }: { finding: Choice; compact: boolean }) {
  const split = f.observation.contextImbalance;
  if (!split) return null;
  return (
    <div className="focus-other">
      <h4>{f.cue}</h4>
      <p>{f.question}</p>
      <p>
        MAGI recorded <strong>{split.condition}</strong> in {split.observed.matches} of {split.observed.n}{" "}
        <strong>{f.option}</strong> cases and {split.comparison.matches} of {split.comparison.n}{" "}
        <strong>{f.alternative}</strong> cases. These starting conditions differ enough that switching options could
        miss the point. Compare clips with the same starting conditions first.
      </p>
      {!compact && <Evidence choice={f} />}
    </div>
  );
}

function Evidence({ choice: f }: { choice: Choice }) {
  const { observed: a, comparison: b, metric } = f.observation;
  return (
    <details className="focus-evidence">
      <summary>
        Why this cue? · {f.confidence === "exploratory" ? "Early evidence" : f.confidence + " confidence"}
      </summary>
      <p>
        These counts show {metric} in this situation. The clips can help you spot other differences that might explain
        the gap.
      </p>
      <div className="focus-pair">
        {[
          { name: f.option, counts: a, samples: f.examples },
          { name: f.alternative, counts: b, samples: f.comparisonExamples },
        ].map(({ name, counts, samples }) => (
          <div key={name}>
            <strong>{name}</strong>
            <span className="mono">{ratio(counts.costs, counts.n)}</span>
            {samples.map((m) =>
              m.replayId != null ? (
                <Link key={m.marker} to={"/game/" + m.replayId + "?frame=" + m.cueFrame}>
                  <Play size={12} /> {m.game} · {m.at} ·{" "}
                  {f.situation.family === "movement"
                    ? m.cost
                      ? "opening conceded"
                      : "no new opening"
                    : m.cost
                      ? "punished"
                      : "no punish recorded"}
                </Link>
              ) : null,
            )}
          </div>
        ))}
      </div>
      <p>Pause before each choice. Predict your response, then play through both examples.</p>
      {f.situation.family === "oos" && [f.option, f.alternative].includes("drop shield") && (
        <p>
          Here, “drop shield” means leaving shield without a classified direct response. A platform shield drop is
          unverified.
        </p>
      )}
      {f.value && (
        <p>
          Comparing similar stage positions, spacing and percent bands, MAGI estimates {f.value.estimatedCostPer100}{" "}
          {f.situation.family === "movement" ? "openings conceded" : "punishes"} per 100 uses of {f.option} versus{" "}
          {f.value.alternativePer100} for {f.alternative}. These estimates describe past games.
        </p>
      )}
    </details>
  );
}

function Settings({ prefs, save, busy }: { prefs: Preferences; save: (v: Preferences) => void; busy: boolean }) {
  const [draft, set] = useState(prefs);
  return (
    <details className="focus-settings">
      <summary>Personalize coaching</summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save(draft);
        }}
      >
        <label>
          Call me
          <input
            value={draft.name}
            maxLength={40}
            placeholder="Replay name"
            onChange={(e) => set({ ...draft, name: e.target.value })}
          />
        </label>
        <label>
          Coaching tone
          <select value={draft.tone} onChange={(e) => set({ ...draft, tone: e.target.value as Preferences["tone"] })}>
            <option value="direct">Direct</option>
            <option value="technical">Technical</option>
            <option value="encouraging">Encouraging</option>
          </select>
        </label>
        <label>
          My current goal
          <input
            maxLength={240}
            value={draft.goal}
            placeholder="What do you want to change?"
            onChange={(e) => set({ ...draft, goal: e.target.value })}
          />
        </label>
        <button type="submit" className="btn" disabled={busy}>
          Save
        </button>
      </form>
      <p>These preferences go to your selected AI provider when you request coaching.</p>
    </details>
  );
}

export function TrainingFocus({ refreshKey, compact = false }: { refreshKey: string | number; compact?: boolean }) {
  const client = useQueryClient();
  const key = ["coachingTraining", refreshKey];
  const { data, error } = useQuery({ queryKey: key, queryFn: () => window.clippi.coachingTraining(), retry: false });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  async function act(action: DevelopmentAction) {
    setBusy(true);
    setNotice("");
    try {
      const result = await window.clippi.coachingTraining(action);
      client.setQueryData(key, result);
      if (action.type === "preferences") setNotice("Coaching preferences saved.");
      if (action.type === "discover") {
        const coverage = result?.coverage;
        const note = coverage
          ? "Added decision context to " + coverage.backfilled + " of " + coverage.total + " older replays. "
          : "";
        setNotice(
          note +
            (!result?.suggestions.length && !result?.review
              ? "No repeatable comparison yet. Try again after importing more games in the same matchup."
              : ""),
        );
      }
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  if (!data)
    return compact ? null : (
      <p className="focus-notice">
        {error?.message ??
          (data === null
            ? "Set your Slippi connect code in Settings to track a practice goal."
            : "Loading practice goals…")}
      </p>
    );
  const { active, progress, suggestions, past, review } = data;
  const choice = active?.finding ?? suggestions[0];
  if (compact && !choice && !review) return null;
  return (
    <Card className="training-focus" aria-label="Training focus">
      <div className="focus-header">
        <h3>
          <Crosshair size={17} />{" "}
          {active ? "Training focus" : !choice && review ? "Replay question" : "Next experiment"}
        </h3>
        {compact ? (
          <Link className="btn btn-ghost" to="/practice">
            {progress
              ? progress.now.n + " / " + progress.reviewWindow + " decisions · Review"
              : choice
                ? "Choose a focus"
                : "Compare clips"}
          </Link>
        ) : (
          <button className="btn btn-ghost" disabled={busy} onClick={() => act({ type: "discover" })}>
            {busy ? "Updating training focus…" : "Find patterns in my replays"}
          </button>
        )}
      </div>
      {choice ? (
        <div>
          <h4>{choice.cue}</h4>
          <p>{choice.experiment}</p>
        </div>
      ) : review ? (
        <ReviewQuestion finding={review} compact={compact} />
      ) : (
        <p>
          Compare your choices in similar situations. Pick one experiment and MAGI will check your next 20 matching
          decisions.
        </p>
      )}
      {!compact && (
        <>
          {progress && <Review progress={progress} />}
          {choice && <Evidence choice={choice} />}
          <div className="focus-actions">
            {active && (
              <button className="btn" disabled={busy} onClick={() => act({ type: "finish" })}>
                {progress?.status === "collecting" ? "End and save trial" : "Save review"}
              </button>
            )}
            {!active && choice && (
              <button
                className="btn btn-primary"
                disabled={busy}
                onClick={() => act({ type: "select", id: choice.id })}
              >
                Track the next {choice.review.opportunities}
              </button>
            )}
          </div>
          {suggestions.some((f) => f.id !== choice?.id) && (
            <details>
              <summary>Other decisions to try</summary>
              {active && <p>Choosing another focus saves the current trial and starts a new one.</p>}
              {suggestions
                .filter((f) => f.id !== choice?.id)
                .map((f) => (
                  <div key={f.id} className="focus-other">
                    <strong>{f.cue}</strong>
                    <p>{f.experiment}</p>
                    <Evidence choice={f} />
                    <button disabled={busy} className="btn" onClick={() => act({ type: "select", id: f.id })}>
                      Track this instead
                    </button>
                  </div>
                ))}
            </details>
          )}
          {choice && review && choice.id !== review.id && (
            <details>
              <summary>Another replay question</summary>
              <ReviewQuestion finding={review} compact={false} />
            </details>
          )}
          {!!past.length && (
            <details>
              <summary>Previous trials · {past.length}</summary>
              {past.map((p, i) => (
                <p key={i}>
                  {p.cue} · {p.now.n} decisions · {p.status === "collecting" ? "ended early" : p.status} ·{" "}
                  {ratio(p.now.costs, p.now.n)} adverse outcomes
                </p>
              ))}
            </details>
          )}
          <Settings prefs={data.preferences} save={(value) => act({ type: "preferences", value })} busy={busy} />
          {notice && <p role="status">{notice}</p>}
        </>
      )}
    </Card>
  );
}
