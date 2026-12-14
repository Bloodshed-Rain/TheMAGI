import { useState, useMemo, useEffect, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useRecentGames, useOverallRecord } from "../hooks/queries";
import { useGlobalStore } from "../stores/useGlobalStore";
import { Card } from "../components/ui/Card";
import { KPI } from "../components/ui/KPI";
import { RecentHighlightList } from "../components/HighlightReel";
import { DataTable } from "../components/ui/DataTable";
import { ResultDot } from "../components/ui/ResultDot";
import { Sparkline } from "../components/ui/Sparkline";
import { EmptyState } from "../components/ui/EmptyState";
import { CoachingCards } from "../components/CoachingCards";
import { BestCharacterCard } from "../components/BestCharacterCard";
import { CareerLeadCard, type CareerAnalysisState } from "../components/CareerLeadCard";
import { TrainingFocus } from "../components/TrainingFocus";
import { extractCareerLead, leadSectionsShown, withoutSections } from "../utils/careerLead";
import { DASHBOARD_FORM_WINDOW, compareWindows, describeChange, type WindowComparison } from "../dashboardFigures";

interface RecentGame {
  id: number;
  playedAt: string | null;
  stage: string;
  playerCharacter: string;
  opponentCharacter: string;
  opponentTag: string;
  result: "win" | "loss" | "draw";
  playerFinalStocks: number;
  opponentFinalStocks: number;
  neutralWinRate: number | null;
  lCancelRate: number | null;
  conversionRate: number | null;
  avgDamagePerOpening: number | null;
  replayPath: string;
}

/** Rows in the Recent games table. The Library has the rest. */
const RECENT_GAME_ROWS = 5;

const fmtRate = (v: number) => `${(v * 100).toFixed(1)}%`;
const fmtNumber = (v: number) => v.toFixed(1);

export function Dashboard({ refreshKey }: { refreshKey: number }) {
  const navigate = useNavigate();
  // Two windows' worth: the newest 20 games and the 20 before them.
  const { data: games = [], isLoading, refetch } = useRecentGames(DASHBOARD_FORM_WINDOW * 2);
  const { data: record, refetch: refetchRecord } = useOverallRecord();
  const [importing, setImporting] = useState(false);
  const [importNotice, setImportNotice] = useState("");
  const [analysisOpen, setAnalysisOpen] = useState(false);
  const analysisRef = useRef<HTMLDivElement | null>(null);
  const career = useCareerAnalysis(refreshKey);
  const triggerRefresh = useGlobalStore((state) => state.triggerRefresh);

  useEffect(() => {
    refetch();
    refetchRecord();
  }, [refreshKey, refetch, refetchRecord]);

  const handleImport = useCallback(async () => {
    const config = await window.clippi.loadConfig();
    const tag = config?.connectCode?.trim() || config?.targetPlayer?.trim();
    if (!tag) {
      navigate("/settings");
      return;
    }
    const folder = await window.clippi.openFolder();
    if (!folder) return;
    setImporting(true);
    try {
      setImportNotice("");
      const result = await window.clippi.importFolder(folder, tag);
      if (result.errors) {
        const reason = result.errorDetails?.[0]?.error || "Check Settings for details.";
        setImportNotice(`${result.imported} imported. ${result.errors} failed. ${reason}`);
      }
      if (result.imported > 0) triggerRefresh();
    } catch (error) {
      setImportNotice(error instanceof Error ? error.message : String(error));
    } finally {
      setImporting(false);
    }
  }, [navigate, triggerRefresh]);

  const allRecent = games as unknown as RecentGame[];
  const form = useMemo(() => {
    const newest = allRecent.slice(0, DASHBOARD_FORM_WINDOW);
    return {
      // Oldest to newest, left to right.
      strip: [...newest].reverse(),
      wins: newest.filter((g) => g.result === "win").length,
      losses: newest.filter((g) => g.result === "loss").length,
      hasEarlierWindow: allRecent.length >= DASHBOARD_FORM_WINDOW * 2,
      neutral: compareWindows(allRecent.map((g) => g.neutralWinRate)),
      lCancel: compareWindows(allRecent.map((g) => g.lCancelRate)),
      conversion: compareWindows(allRecent.map((g) => g.conversionRate)),
      damage: compareWindows(allRecent.map((g) => g.avgDamagePerOpening)),
    };
  }, [allRecent]);

  const openAnalysis = useCallback(() => {
    setAnalysisOpen(true);
    requestAnimationFrame(() => analysisRef.current?.scrollIntoView({ block: "start", behavior: "smooth" }));
  }, []);

  // The panel the lead card opens shows the rest of the analysis: whatever the card
  // itself shows is left out. While a new analysis is being written the whole stream is shown.
  const careerTiles = career.result && !career.result.insufficient ? (career.result.progress?.improved.length ?? 0) : 0;
  const analysisText = useMemo(
    () =>
      career.streaming
        ? career.text
        : withoutSections(career.text, leadSectionsShown(extractCareerLead(career.text), careerTiles)),
    [career.streaming, career.text, careerTiles],
  );

  if (isLoading) {
    // The layout is known before the data is, so hold its shape instead of a spinner.
    return (
      <div className="dash" aria-busy="true">
        <div className="dash-header">
          <div className="page-header">
            <h1>Dashboard</h1>
            <p>Loading your games</p>
          </div>
        </div>
        {importNotice && <p role="status">{importNotice}</p>}
        <div className="dash-row">
          <div className="card dash-skeleton-card dash-row-main" aria-hidden="true">
            <span className="anim-shimmer skeleton-line" style={{ width: 120 }} />
            <span className="anim-shimmer skeleton-line" style={{ width: "62%" }} />
            <span className="anim-shimmer skeleton-line" style={{ width: "48%" }} />
          </div>
          <div className="card dash-skeleton-card dash-row-side" aria-hidden="true">
            <span className="anim-shimmer skeleton-line" style={{ width: 120 }} />
            <span className="anim-shimmer skeleton-line" style={{ width: "62%" }} />
          </div>
        </div>
        <div className="kpi-grid">
          <KPI label="Neutral win rate" value={null} loading />
          <KPI label="L-cancel rate" value={null} loading />
          <KPI label="Conversion" value={null} loading />
          <KPI label="Damage / opening" value={null} loading />
        </div>
      </div>
    );
  }

  if (games.length === 0) {
    return (
      <div className="dashboard-empty-wrap">
        <EmptyState
          title="No replays imported yet"
          sub={importNotice || "Point MAGI at your Slippi folder to start tracking stats and coaching."}
          cta={{ label: "Import Replays", onClick: handleImport }}
        />
      </div>
    );
  }

  const wins = record?.wins ?? 0;
  const losses = record?.losses ?? 0;
  const totalGames = record?.totalGames ?? allRecent.length;
  const decided = wins + losses;
  const windowGames = form.strip.length;
  const recentRows = allRecent.slice(0, RECENT_GAME_ROWS);

  return (
    <div className="dash">
      <div className="dash-header">
        <div className="page-header">
          <h1>Dashboard</h1>
          <p>
            {totalGames.toLocaleString("en-US")} games · {wins.toLocaleString("en-US")}W–
            {losses.toLocaleString("en-US")}L
            {decided > 0
              ? ` · ${((wins / decided) * 100).toFixed(1)}% of ${decided.toLocaleString("en-US")} decided`
              : ""}
          </p>
        </div>
        <button className="btn" type="button" onClick={handleImport} disabled={importing}>
          {importing ? "Importing…" : "Import replays"}
        </button>
      </div>

      <div className="dash-row">
        <CareerLeadCard
          career={career}
          analysisOpen={analysisOpen}
          onOpenAnalysis={openAnalysis}
          onCloseAnalysis={() => setAnalysisOpen(false)}
          onPractice={() => navigate("/practice")}
        />
        <BestCharacterCard refreshKey={refreshKey} />
      </div>

      <TrainingFocus compact refreshKey={refreshKey + "-" + career.loading} />
      {(analysisOpen || career.streaming) && career.text && (
        <div ref={analysisRef} className="dash-analysis-anchor">
          <Card className="clippi-card dash-analysis">
            <div className="dash-card-head">
              <div className="card-title">
                {career.streaming ? "MAGI on your whole record" : "The rest of MAGI's read on your whole record"}
              </div>
              {!career.streaming && (
                <button
                  type="button"
                  className="btn btn-ghost btn-icon-small dash-link-btn"
                  onClick={() => setAnalysisOpen(false)}
                >
                  Close
                </button>
              )}
            </div>
            <div className="dash-oracle-body">
              <CoachingCards text={analysisText} isStreaming={career.streaming} />
            </div>
          </Card>
        </div>
      )}

      <section className="dash-form" aria-labelledby="dash-form-heading">
        <div className="dash-form-head">
          <div className="dash-form-title">
            <h3 id="dash-form-heading">
              Last {windowGames} {windowGames === 1 ? "game" : "games"}
            </h3>
            <span className="result-strip" role="group" aria-label="Results, oldest to newest">
              {form.strip.map((g, i) => (
                <button
                  key={g.id}
                  type="button"
                  className="result-dot-button"
                  onClick={() => navigate(`/game/${g.id}`)}
                  aria-label={`Open ${g.result} vs ${g.opponentTag}`}
                  title={`${g.result} vs ${g.opponentTag}`}
                >
                  <ResultDot
                    result={g.result === "win" ? "win" : g.result === "loss" ? "loss" : "draw"}
                    latest={i === form.strip.length - 1}
                    aria-hidden
                  />
                </button>
              ))}
            </span>
            <span className="dash-form-record mono">
              {form.wins}–{form.losses}
            </span>
          </div>
          <div className="dash-form-aside">
            <span className="dash-meta">
              {form.hasEarlierWindow
                ? `Change is against the ${DASHBOARD_FORM_WINDOW} games before`
                : `Change appears once you have ${DASHBOARD_FORM_WINDOW * 2} games`}
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-icon-small dash-link-btn"
              onClick={() => navigate("/trends")}
            >
              Trends →
            </button>
          </div>
        </div>

        <div className="kpi-grid dash-form-kpis">
          <FormKpi label="Neutral win rate" comparison={form.neutral} unit="rate" games={windowGames} />
          <FormKpi label="L-cancel rate" comparison={form.lCancel} unit="rate" games={windowGames} />
          <FormKpi label="Conversion" comparison={form.conversion} unit="rate" games={windowGames} />
          <FormKpi label="Damage / opening" comparison={form.damage} unit="number" games={windowGames} />
        </div>
      </section>

      <div className="dash-row">
        <Card className="dash-row-main dash-games">
          <div className="dash-card-head">
            <div className="card-title">Recent games</div>
            <button
              type="button"
              className="btn btn-ghost btn-icon-small dash-link-btn"
              onClick={() => navigate("/library")}
            >
              Library →
            </button>
          </div>
          <DataTable colWidths={["40px", undefined, undefined, undefined, "76px"]} className="dash-games-table">
            <thead>
              <tr>
                <th>
                  <span className="sr-only">Result</span>
                </th>
                <th>Matchup</th>
                <th>Opponent</th>
                <th>Stage</th>
                <th>Stocks</th>
              </tr>
            </thead>
            <tbody>
              {recentRows.map((g) => (
                <tr
                  key={g.id}
                  onClick={() => navigate(`/game/${g.id}`)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      navigate(`/game/${g.id}`);
                    }
                  }}
                  tabIndex={0}
                  role="button"
                  aria-label={`Open ${g.result}: ${g.playerCharacter} versus ${g.opponentCharacter}, ${g.opponentTag}`}
                  className="dash-games-row"
                >
                  <td>
                    <ResultDot result={g.result === "win" ? "win" : g.result === "loss" ? "loss" : "draw"} />
                  </td>
                  <td className="dash-games-matchup">
                    {g.playerCharacter} <span>vs</span> {g.opponentCharacter}
                  </td>
                  <td className="dash-games-quiet">{g.opponentTag}</td>
                  <td className="dash-games-quiet">{g.stage}</td>
                  <td className="mono">
                    {g.playerFinalStocks}-{g.opponentFinalStocks}
                  </td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        </Card>

        <RecentHighlightList refreshKey={refreshKey} />
      </div>
    </div>
  );
}

function FormKpi({
  label,
  comparison,
  unit,
  games,
}: {
  label: string;
  comparison: WindowComparison;
  unit: "rate" | "number";
  games: number;
}) {
  const fmt = unit === "rate" ? fmtRate : fmtNumber;
  const change = describeChange(comparison, unit);
  const { series } = comparison;
  const sparkLabel =
    series.length > 1
      ? `${label}, last ${games} games oldest to newest, ${fmt(series[0]!)} to ${fmt(series[series.length - 1]!)}`
      : "";
  return (
    <KPI
      label={label}
      value={comparison.current != null ? fmt(comparison.current) : "—"}
      sub={change.label}
      subTone={change.tone}
      spark={
        series.length > 1 ? (
          <span className="kpi-spark" role="img" aria-label={sparkLabel}>
            <Sparkline values={series} kind="spark" />
          </span>
        ) : undefined
      }
    />
  );
}

function useCareerAnalysis(refreshKey: number): CareerAnalysisState {
  const [result, setResult] = useState<CareerAnalysisResult | null>(null);
  const [streamText, setStreamText] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const runningRef = useRef(false);

  const run = useCallback(async (force: boolean) => {
    if (runningRef.current) return;
    runningRef.current = true;
    setLoading(true);
    setError(null);
    setStreamText("");
    const streamId = crypto.randomUUID();
    const removeListener = window.clippi.onAnalysisStream((chunk, sid) => {
      if (sid !== undefined && sid !== streamId) return;
      setStreamText((prev) => prev + chunk);
    });
    try {
      setResult(await window.clippi.analyzeCareer(force, streamId));
    } catch (err) {
      const message = (err instanceof Error ? err.message : String(err)).replace(
        /^Error invoking remote method 'analyze:career':\s*(?:Error:\s*)?/,
        "",
      );
      setError(
        message === "fetch failed"
          ? "MAGI could not reach your AI provider. Check your connection and try again."
          : message,
      );
    } finally {
      removeListener();
      setStreamText("");
      setLoading(false);
      runningRef.current = false;
    }
  }, []);

  // A cached analysis comes back without an AI call; the first one is generated once.
  useEffect(() => {
    run(false);
  }, [run, refreshKey]);

  const streaming = loading && !!streamText;
  const stored = result && !result.insufficient ? result.text : "";
  return { result, text: streaming ? streamText : stored, loading, streaming, error, run };
}
