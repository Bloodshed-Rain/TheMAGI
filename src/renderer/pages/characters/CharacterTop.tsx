import { lazy, Suspense } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { Card } from "../../components/ui/Card";
import { KPI } from "../../components/ui/KPI";
import { ResultDot } from "../../components/ui/ResultDot";
import { Sparkline } from "../../components/ui/Sparkline";
import { CharacterCardImage } from "../../components/CharacterArt";
import { CHARACTER_IMAGE_URLS } from "../../characterMeta";
import { useCharacterBlurb } from "../../hooks/queries";
import { EVENT_SAMPLE_GUARDS, type CharacterBlurbResult } from "../../../characterEventProfile";
import {
  CHARACTER_SECTIONS,
  parseCharacterRead,
  type CharacterReadPoint,
  type CharacterSectionId,
} from "../../../characterRead";
import type { RadarGameStats, RadarStats } from "../../radarStats";
import { average, halvesNote, metricValues, recentResultsLine, type CharacterGameRow, type GameMetric } from "./ledes";
import { accentVars, relTime } from "./shared";

const PlayerRadar = lazy(() => import("../../components/RadarChart").then((m) => ({ default: m.PlayerRadar })));

/** Result dots in the identity strip, and games in each headline sparkline. */
const FORM_STRIP_GAMES = 20;
const SPARK_GAMES = 30;

interface HeadlineMetric {
  key: GameMetric;
  label: string;
  unit: "rate" | "number";
  fmt: (v: number) => string;
  lowerIsBetter?: boolean;
}

const HEADLINE_METRICS: HeadlineMetric[] = [
  { key: "neutralWinRate", label: "Neutral win rate", unit: "rate", fmt: (v) => `${(v * 100).toFixed(1)}%` },
  { key: "conversionRate", label: "Conversion rate", unit: "rate", fmt: (v) => `${(v * 100).toFixed(0)}%` },
  { key: "lCancelRate", label: "L-cancel rate", unit: "rate", fmt: (v) => `${(v * 100).toFixed(0)}%` },
  {
    key: "openingsPerKill",
    label: "Openings per kill",
    unit: "number",
    fmt: (v) => v.toFixed(1),
    lowerIsBetter: true,
  },
];

// ── Identity + headline figures ──────────────────────────────────────

export function CharacterIdentity({
  character,
  color,
  glowColor,
  emoji,
  games,
  wins,
  losses,
  rows,
}: {
  character: string;
  color: string;
  glowColor: string;
  emoji: string;
  games: number;
  wins: number;
  losses: number;
  /** Per-game rows, newest first. */
  rows: CharacterGameRow[];
}) {
  const navigate = useNavigate();
  const decided = wins + losses;
  const strip = rows.slice(0, FORM_STRIP_GAMES).reverse();
  const stripResults = rows.map((r) => r.result).filter((r): r is "win" | "loss" | "draw" => r != null);
  const recentLine = recentResultsLine(stripResults);
  const oldestFirst = [...rows].reverse();

  const kpis = HEADLINE_METRICS.map((metric) => {
    const values = metricValues(oldestFirst, metric.key);
    const mean = average(values);
    const note = halvesNote(values, metric.unit, metric.lowerIsBetter);
    const spark = values.slice(-SPARK_GAMES);
    const baseSub =
      values.length > 0 ? `Average of ${values.length} ${values.length === 1 ? "game" : "games"}` : "No games";
    return (
      <KPI
        key={metric.key}
        label={metric.label}
        value={mean != null ? metric.fmt(mean) : "—"}
        sub={note ? note.label : metric.lowerIsBetter ? `Lower is better. ${baseSub}` : baseSub}
        subTone={note ? note.tone : "neutral"}
        spark={
          spark.length > 1 ? (
            <span
              className="kpi-spark"
              role="img"
              aria-label={`${metric.label} per game, last ${spark.length} games oldest first, ${metric.fmt(spark[0]!)} to ${metric.fmt(spark[spark.length - 1]!)}`}
            >
              <Sparkline values={spark} kind="spark" color={note?.tone === "bad" ? "var(--loss)" : "var(--accent)"} />
            </span>
          ) : undefined
        }
      />
    );
  });
  // The figure stands in the middle of the page with two headline figures on each side.
  const half = Math.ceil(kpis.length / 2);

  return (
    <div className="char-top">
      <Card tone="chrome-plate" specular className="char-identity" style={accentVars(color, glowColor)}>
        <div className="char-identity-copy">
          <h1 className="char-identity-name">{character}</h1>
          <div className="char-identity-record mono">
            {games} {games === 1 ? "game" : "games"}
            {decided > 0 ? ` · ${wins}–${losses} · ${((wins / decided) * 100).toFixed(1)}% win rate` : ""}
          </div>
        </div>
        <div className="char-identity-art" aria-hidden="true">
          {CHARACTER_IMAGE_URLS[character] ? (
            <div className="character-hero-art-xl">
              <CharacterCardImage character={character} variant="portrait" color={color} idle />
            </div>
          ) : (
            <div className="char-identity-emoji">{emoji}</div>
          )}
        </div>
        {strip.length > 0 && (
          <div className="char-identity-form">
            <div className="char-eyebrow">
              Last {strip.length} {strip.length === 1 ? "game" : "games"}, oldest first
            </div>
            <div className="result-strip" role="group" aria-label="Results, oldest first">
              {strip.map((g, i) => {
                const result = g.result ?? "draw";
                const versus = g.opponentTag || g.opponentCharacter || "opponent";
                return (
                  <button
                    key={g.gameId ?? i}
                    type="button"
                    className="result-dot-button"
                    disabled={g.gameId == null}
                    onClick={() => navigate(`/game/${g.gameId}`)}
                    aria-label={`Open ${result} vs ${versus}`}
                    title={`${result} vs ${versus}`}
                  >
                    <ResultDot result={result} latest={i === strip.length - 1} aria-hidden />
                  </button>
                );
              })}
            </div>
            {recentLine && <div className="char-identity-line">{recentLine}</div>}
          </div>
        )}
      </Card>

      <div className="kpi-grid char-kpis char-kpis--left">{kpis.slice(0, half)}</div>
      <div className="kpi-grid char-kpis char-kpis--right">{kpis.slice(half)}</div>
    </div>
  );
}

// ── The read ─────────────────────────────────────────────────────────

function ReadPoint({
  title,
  point,
  onJump,
}: {
  title: string;
  point: CharacterReadPoint;
  onJump: (section: CharacterSectionId) => void;
}) {
  const section = CHARACTER_SECTIONS.find((s) => s.id === point.section);
  return (
    <div className="char-read-point">
      <h3>{title}</h3>
      <p>{point.text}</p>
      {section && (
        <button type="button" className="char-read-link" onClick={() => onJump(section.id)}>
          {section.linkLabel}
        </button>
      )}
    </div>
  );
}

export function ReadCard({
  character,
  games,
  onJump,
}: {
  character: string;
  games: number;
  onJump: (section: CharacterSectionId) => void;
}) {
  const { data, isLoading, isError, error, refetch } = useCharacterBlurb(character);
  const queryClient = useQueryClient();
  const regenerate = useMutation({
    mutationFn: () => window.clippi.analyzeCharacterBlurb(character, true),
    onSuccess: (result: CharacterBlurbResult) => {
      queryClient.setQueryData(["characterBlurb", character], result);
    },
  });

  const insufficient = data && data.insufficient ? data : null;
  const blurb = data && !data.insufficient ? data : null;
  const parsed = blurb ? parseCharacterRead(blurb.text) : null;
  const failure = regenerate.isError ? regenerate.error : isError ? error : null;
  const busy = isLoading || regenerate.isPending;
  const points = parsed
    ? ([
        ["Fix this first", parsed.fixFirst],
        ["Also worth fixing", parsed.alsoFix],
        ["Keep doing", parsed.keepDoing],
      ] as const)
    : [];

  return (
    <Card className="char-read">
      <div className="char-head">
        <div className="card-title">The read</div>
        {(blurb || failure) && (
          <button
            type="button"
            className="btn btn-ghost btn-icon-small"
            aria-label="Refresh the read"
            title="Write the read again from your current games"
            onClick={() => (blurb ? regenerate.mutate() : void refetch())}
            disabled={busy}
          >
            <RefreshCw size={14} className={regenerate.isPending ? "char-read-spin" : undefined} aria-hidden="true" />
          </button>
        )}
      </div>

      {isLoading && (
        <div className="char-read-skeleton" role="status">
          <span className="anim-shimmer skeleton-line" style={{ width: "92%" }} />
          <span className="anim-shimmer skeleton-line" style={{ width: "74%" }} />
          <span className="sr-only">Writing the read from your {character} games</span>
        </div>
      )}

      {failure && !busy && (
        <p className="char-read-error" role="alert">
          The read could not be written: {failure instanceof Error ? failure.message : String(failure)}
        </p>
      )}

      {insufficient && (
        <p className="char-note">
          Play at least {EVENT_SAMPLE_GUARDS.blurbGamesMin} games with {character} to get a read (
          {insufficient.gamesPlayed} played). Everything measured so far is below.
        </p>
      )}

      {blurb && (
        <div className={regenerate.isPending ? "char-read-body char-read-body--pending" : "char-read-body"}>
          {/* A read stored before the labelled format is shown as written. */}
          <p className="char-read-lede">{parsed ? parsed.read : blurb.text}</p>
          {points.some(([, point]) => point) && (
            <div className="char-read-points">
              {points.map(([title, point]) =>
                point ? <ReadPoint key={title} title={title} point={point} onJump={onJump} /> : null,
              )}
            </div>
          )}
          <div className="char-meta char-read-caption">
            Written from your {games} {character} {games === 1 ? "game" : "games"} · {relTime(blurb.createdAt)}
          </div>
        </div>
      )}
    </Card>
  );
}

// ── Form radar ───────────────────────────────────────────────────────

const RADAR_AXIS_LABELS: Record<keyof RadarStats, string> = {
  neutral: "Neutral",
  punish: "Punish",
  techSkill: "Execution",
  defense: "Defense",
  edgeguard: "Edgeguard",
  consistency: "Consistency",
  mixups: "Mixups",
  diQuality: "DI",
};

function rankAxes(stats: RadarStats, direction: "strongest" | "lowest"): string {
  return (Object.keys(RADAR_AXIS_LABELS) as Array<keyof RadarStats>)
    .map((key) => ({ label: RADAR_AXIS_LABELS[key], value: Math.round(stats[key]) }))
    .sort(
      (a, b) => (direction === "strongest" ? b.value - a.value : a.value - b.value) || a.label.localeCompare(b.label),
    )
    .slice(0, 2)
    .map((axis) => `${axis.label} ${axis.value}`)
    .join(", ");
}

export function FormRadarCard({
  character,
  color,
  glowColor,
  stats,
  games,
}: {
  character: string;
  color: string;
  glowColor: string;
  stats: RadarStats;
  games: RadarGameStats[];
}) {
  return (
    <Card className="char-radar" style={accentVars(color, glowColor)}>
      <div className="card-title">
        Form across {games.length} {games.length === 1 ? "game" : "games"}
      </div>
      <Suspense
        fallback={
          <div className="char-radar-loading">
            <div className="spinner" />
          </div>
        }
      >
        <PlayerRadar stats={stats} games={games} accentColor={color} hideComparison />
      </Suspense>
      <p className="char-note">
        Strongest: {rankAxes(stats, "strongest")}. Lowest: {rankAxes(stats, "lowest")}. Each score runs 0 to 100 and is
        built from your {character} games only. It is not a ranking against other players.
      </p>
    </Card>
  );
}
