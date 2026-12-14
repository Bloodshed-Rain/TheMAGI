import { useMemo, type CSSProperties } from "react";
import Markdown from "react-markdown";
import { Trophy } from "lucide-react";
import { Card } from "./ui/Card";
import { describeProgress, extractCareerLead, leadSectionsShown } from "../utils/careerLead";
import { parseCoachingSections } from "../utils/parseCoachingSections";

export interface CareerAnalysisState {
  result: CareerAnalysisResult | null;
  /** The analysis text to show: the stream while it is being written, then the stored text. */
  text: string;
  loading: boolean;
  streaming: boolean;
  error: string | null;
  run: (force: boolean) => void;
}

const rank = (index: number) => String(index + 1).padStart(2, "0");

/**
 * The Dashboard's lead card: "Your Melee career so far". It opens with what
 * the player does well (the analysis's "What Wins You Games" bullets), then
 * what has improved between their first games and their latest: measured
 * "then → now" tiles from the database, or the analysis's own account when no
 * headline number cleared the bar. Everything else in the analysis, including
 * what to fix, opens below.
 */
export function CareerLeadCard({
  career,
  analysisOpen,
  onOpenAnalysis,
  onCloseAnalysis,
  onPractice,
}: {
  career: CareerAnalysisState;
  analysisOpen: boolean;
  onOpenAnalysis: () => void;
  onCloseAnalysis: () => void;
  onPractice: () => void;
}) {
  const { result, loading, error, run } = career;
  const insufficient = result && result.insufficient ? result : null;
  const ready = result && !result.insufficient ? result : null;
  const newGames = ready ? ready.gamesNow - ready.gamesAnalyzed : 0;
  const lead = useMemo(() => (ready ? extractCareerLead(ready.text) : null), [ready]);
  // An analysis without the two lead sections (an older format) leads with its first section instead.
  const fallback = useMemo(() => {
    if (!ready || lead) return null;
    const sections = parseCoachingSections(ready.text);
    const first = sections[0];
    return first ? { heading: first.heading, content: first.content, otherSections: sections.length - 1 } : null;
  }, [ready, lead]);
  const progress = ready?.progress ?? null;
  const tiles = useMemo(() => (progress ? progress.improved.map(describeProgress) : []), [progress]);
  const progressText = tiles.length === 0 ? (lead?.progress ?? "") : "";
  const otherSections = lead
    ? lead.sectionCount - leadSectionsShown(lead, tiles.length).length
    : (fallback?.otherSections ?? 0);
  const showProgress = !!ready && (!!progressText || !!progress);

  return (
    <Card tone="chrome-plate" className="dash-row-main dash-career" aria-labelledby="dash-career-heading">
      <div className="dash-card-head">
        <div className="dash-career-eyebrow">
          <span className="dash-career-icon" aria-hidden="true">
            <Trophy size={16} />
          </span>
          <h2 id="dash-career-heading" className="dash-career-heading">
            Your Melee career so far
          </h2>
        </div>
        {ready && (
          <span className="dash-meta">
            {ready.gamesAnalyzed.toLocaleString("en-US")} of {ready.gamesNow.toLocaleString("en-US")} games · written{" "}
            {ready.createdAt.slice(0, 10)}
          </span>
        )}
      </div>

      {insufficient && !error && !loading && (
        <div className="dash-career-section">
          <h3 className="dash-career-lede">Your story starts here</h3>
          <p className="dash-career-text">
            Import at least {insufficient.minGames} games and MAGI will tell you what wins you games and how far you
            have come ({insufficient.gamesPlayed} so far).
          </p>
        </div>
      )}

      {loading && !ready && (
        <div className="dash-career-section">
          <div className="analyze-loading">
            <div className="spinner" />
            <span>Reading every game you have recorded…</span>
          </div>
        </div>
      )}

      {error && !loading && (
        <div className="dash-career-section" role="alert">
          <h3 className="dash-career-lede">
            {ready ? "Refresh failed. Your previous analysis is shown below." : "The analysis could not be written"}
          </h3>
          <p className="dash-career-text dash-career-error">{error}</p>
          <div>
            <button className="btn" type="button" onClick={() => run(true)}>
              {ready ? "Retry refresh" : "Try again"}
            </button>
          </div>
        </div>
      )}

      {ready && lead && lead.strengths.length > 0 && (
        <section className="dash-career-section" aria-labelledby="dash-career-strengths-heading">
          <div className="dash-career-subhead">
            <h3 id="dash-career-strengths-heading">What wins you games</h3>
          </div>
          <ol className="dash-career-strengths">
            {lead.strengths.map((strength, i) => (
              <li key={strength.title} className="dash-career-strength">
                <span className="dash-career-rank" aria-hidden="true">
                  {rank(i)}
                </span>
                <div className="dash-career-strength-copy">
                  <h4 className="dash-career-strength-title">{strength.title}</h4>
                  <div className="dash-career-text">
                    <Markdown>{strength.text}</Markdown>
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}

      {ready && !lead && fallback && (
        <div className="dash-career-section">
          <h3 className="dash-career-lede">{fallback.heading}</h3>
          <div className="dash-career-text">
            <Markdown>{fallback.content}</Markdown>
          </div>
        </div>
      )}

      {showProgress && (
        <section className="dash-career-section" aria-labelledby="dash-career-progress-heading">
          <div className="dash-career-subhead">
            <h3 id="dash-career-progress-heading">How far you&rsquo;ve come</h3>
            {progress && (
              <span className="dash-meta">
                First {progress.windowGames} games → latest {progress.windowGames}
              </span>
            )}
          </div>
          {tiles.length > 0 && (
            <ul className="dash-career-tiles">
              {tiles.map((tile) => (
                <li
                  key={tile.label}
                  className="dash-career-tile"
                  aria-label={`${tile.label}: ${tile.then} in your first ${progress!.windowGames} games, ${tile.now} in your latest ${progress!.windowGames}`}
                >
                  <span className="dash-career-tile-label">{tile.label}</span>
                  <span className="dash-career-tile-values" aria-hidden="true">
                    <span className="dash-career-tile-then">{tile.then}</span>
                    <span className="dash-career-tile-arrow">→</span>
                    <span className="dash-career-tile-now">{tile.now}</span>
                  </span>
                  <span
                    className="dash-career-track"
                    aria-hidden="true"
                    style={{ "--then": `${tile.thenAt}%`, "--now": `${tile.nowAt}%` } as CSSProperties}
                  >
                    <span className="dash-career-track-span" />
                    <span className="dash-career-track-then" />
                    <span className="dash-career-track-now" />
                  </span>
                  <span className="dash-career-tile-change">{tile.change}</span>
                  <span className="dash-career-tile-counts">{tile.counts}</span>
                </li>
              ))}
            </ul>
          )}
          {progress && tiles.length === 0 && !progressText && (
            <p className="dash-career-text">
              None of your headline numbers is up yet between your first {progress.windowGames} games and your latest{" "}
              {progress.windowGames}.
            </p>
          )}
          {progressText && (
            <div className="dash-career-text">
              <Markdown>{progressText}</Markdown>
            </div>
          )}
        </section>
      )}

      {ready && (
        <div className="dash-career-foot">
          <div className="dash-career-actions">
            <button
              className="btn btn-primary"
              type="button"
              aria-expanded={analysisOpen}
              onClick={analysisOpen ? onCloseAnalysis : onOpenAnalysis}
            >
              {analysisOpen ? "Hide analysis" : "Open analysis"}
            </button>
            <button className="btn btn-ghost" type="button" onClick={onPractice}>
              Practice plan
            </button>
            {newGames > 0 && !loading && !error && (
              <button className="btn btn-ghost" type="button" onClick={() => run(true)}>
                Refresh with {newGames} new {newGames === 1 ? "game" : "games"}
              </button>
            )}
            {loading && <span className="dash-meta">Rewriting with your new games…</span>}
          </div>
          {otherSections > 0 && (
            <span className="dash-meta">
              {otherSections} more {otherSections === 1 ? "section" : "sections"} inside · what to work on next
            </span>
          )}
        </div>
      )}
    </Card>
  );
}
