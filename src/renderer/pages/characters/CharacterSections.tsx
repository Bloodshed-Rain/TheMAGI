import { useState, type ReactNode } from "react";
import { useQueries } from "@tanstack/react-query";
import { Eye, Play } from "lucide-react";
import { Card } from "../../components/ui/Card";
import { DataTable } from "../../components/ui/DataTable";
import { Pill, PillRow } from "../../components/ui/Pill";
import { WinrateBar } from "../../components/ui/WinrateBar";
import { buildSparklinePoints } from "../../components/ui/sparklineMath";
import { useReplayPlayerStore } from "../../stores/useReplayPlayerStore";
import {
  DI_VERDICT_ORDER,
  EDGEGUARD_DEPTH_ORDER,
  EVENT_SAMPLE_GUARDS,
  RECOVERY_ROUTE_ORDER,
  SHIELD_GRADE_ORDER,
  type CharacterEventProfile,
} from "../../../characterEventProfile";
import {
  TECHNIQUE_EXPLANATIONS,
  techniqueClipSource,
  type CharacterTechniqueExample,
} from "../../../characterTechniqueExamples";
import type { CharacterSectionId } from "../../../characterRead";
import {
  MATCHUP_TRUST_MIN,
  READABLE_PUNISHED,
  STAGE_TRUST_MIN,
  WHIFF_HOT_RATE,
  buildHabitSituations,
  winRateOf,
  type HabitFilter,
  type RecordRow,
} from "./ledes";
import {
  countOf,
  depthLabel,
  directionLabel,
  fmtDuration,
  frames,
  gradeLabel,
  moveLabel,
  optionLabel,
  orderBy,
  routeLabel,
  situationCount,
  situationLabel,
  verdictLabel,
} from "./shared";

// ── Shell ────────────────────────────────────────────────────────────

/** One numbered section: a lede column that stays in view beside its cards. */
export function SectionShell({
  id,
  number,
  title,
  lede,
  description,
  children,
}: {
  id: CharacterSectionId;
  number: string;
  title: string;
  /** The measured sentence that leads the section; omitted when nothing is measured yet. */
  lede: string | null;
  description: string;
  children: ReactNode;
}) {
  return (
    <section id={`char-${id}`} className="char-section" aria-labelledby={`char-${id}-title`}>
      <div className="char-section-lede">
        <div className="char-section-number mono">{number}</div>
        <h2 id={`char-${id}-title`}>{title}</h2>
        {lede && <p className="char-section-statement">{lede}</p>}
        <p className="char-note">{description}</p>
      </div>
      <div className="char-section-cards">{children}</div>
    </section>
  );
}

function SectionCard({ title, wide, children }: { title: ReactNode; wide?: boolean; children: ReactNode }) {
  return (
    <Card className={wide ? "char-panel char-panel--wide" : "char-panel"}>
      {typeof title === "string" ? <div className="card-title">{title}</div> : title}
      {children}
    </Card>
  );
}

function StatCell({ label, value, tone, sub, dim }: StatCellProps) {
  return (
    <div className={dim ? "stat-group-cell char-dim" : "stat-group-cell"}>
      <div className="stat-group-label">{label}</div>
      <div className={`stat-group-value mono${tone ? ` char-tone-${tone}` : ""}`}>
        {tone && <span aria-hidden="true">{tone === "good" ? "▲ " : "▼ "}</span>}
        {value}
      </div>
      {sub}
    </div>
  );
}

interface StatCellProps {
  label: string;
  value: string;
  tone?: "good" | "bad" | undefined;
  sub?: ReactNode;
  dim?: boolean;
}

/** A row of: label, share bar, "n of total", and an outcome. */
function OptionRow({
  label,
  badge,
  share,
  count,
  outcome,
  hot,
  dim,
}: {
  label: string;
  badge?: ReactNode;
  share: number;
  count: string;
  outcome: string;
  hot?: boolean;
  dim?: boolean;
}) {
  return (
    <div className={dim ? "char-option char-dim" : "char-option"}>
      <div className="char-option-label">
        <span>{label}</span>
        {badge}
      </div>
      <WinrateBar value={share} />
      <div className="char-option-count mono">{count}</div>
      <div className={`char-option-outcome mono${hot ? " char-tone-bad" : ""}`}>
        {hot && <span aria-hidden="true">▼ </span>}
        {outcome}
      </div>
    </div>
  );
}

function SegmentBar({
  label,
  segments,
}: {
  label: string;
  segments: Array<{ key: string; label: string; count: number; color: string }>;
}) {
  return (
    <>
      <div
        className="char-segments"
        role="img"
        aria-label={`${label}: ${segments.map((s) => `${s.label} ${s.count}`).join(", ")}`}
      >
        {segments.map((s) => (
          <div key={s.key} style={{ flex: `${s.count} 0 0`, background: s.color }} />
        ))}
      </div>
      <div className="char-legend">
        {segments.map((s) => (
          <div key={s.key} className="char-legend-item">
            <span className="char-legend-swatch" style={{ background: s.color }} aria-hidden="true" />
            <span>{s.label}</span>
            <span className="mono char-legend-count">{s.count}</span>
          </div>
        ))}
      </div>
    </>
  );
}

// ── 01 Neutral ───────────────────────────────────────────────────────

const NEUTRAL_CHART = { width: 640, height: 96 };
/** Games drawn in the game-by-game chart: the most recent ones, so each game stays visible as a point. */
const NEUTRAL_CHART_GAMES = 100;
/** Own moves listed in the whiff and shield tables. */
const MOVE_TABLE_ROWS = 5;
/** A move is marked when the defender punishes it more than 3 times in 10 blocks. */
const SHIELD_HOT_RATE = 0.3;

export function NeutralCards({
  neutralOldestFirst,
  avgNeutral,
  profile,
}: {
  neutralOldestFirst: number[];
  avgNeutral: number | null;
  profile: CharacterEventProfile | null | undefined;
}) {
  const games = neutralOldestFirst.length;
  const charted = neutralOldestFirst.slice(-NEUTRAL_CHART_GAMES);
  const whiffs = profile?.whiffs;
  const pressure = profile?.shield.pressure;
  const exposure = [...(whiffs?.exposure ?? [])]
    .filter((row) => row.opportunities > 0)
    .sort((a, b) => b.total - a.total || a.attackLabel.localeCompare(b.attackLabel))
    .slice(0, MOVE_TABLE_ROWS);
  const shielded = [...(pressure?.byMove ?? [])]
    .filter((m) => m.blocks >= EVENT_SAMPLE_GUARDS.shieldMoveMin)
    .sort((a, b) => b.punishedByDefender - a.punishedByDefender || a.attackLabel.localeCompare(b.attackLabel))
    .slice(0, MOVE_TABLE_ROWS);
  const captureGuarded = (whiffs?.captureOpportunities ?? 0) >= EVENT_SAMPLE_GUARDS.whiffCaptureMin;

  return (
    <>
      <SectionCard title="Neutral win rate, game by game" wide>
        <div className="char-neutral-chart">
          <div className="char-neutral-figure">
            <div className="kpi-value">{avgNeutral != null ? `${(avgNeutral * 100).toFixed(1)}%` : "—"}</div>
            <div className="kpi-sub">
              Average of {games} {games === 1 ? "game" : "games"}
            </div>
          </div>
          {charted.length > 1 && (
            <svg
              className="sparkline char-neutral-line"
              viewBox={`0 0 ${NEUTRAL_CHART.width} ${NEUTRAL_CHART.height}`}
              preserveAspectRatio="none"
              role="img"
              aria-label={`Neutral win rate per game, last ${charted.length} games oldest first, ${(charted[0]! * 100).toFixed(1)}% to ${(charted[charted.length - 1]! * 100).toFixed(1)}%`}
            >
              <line
                x1="0"
                y1={NEUTRAL_CHART.height / 2}
                x2={NEUTRAL_CHART.width}
                y2={NEUTRAL_CHART.height / 2}
                stroke="var(--border-muted)"
                strokeDasharray="3 3"
                vectorEffect="non-scaling-stroke"
              />
              <polyline
                points={buildSparklinePoints(charted, NEUTRAL_CHART.width, NEUTRAL_CHART.height, [0, 1])}
                fill="none"
                stroke="var(--accent)"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          )}
          <div className="char-meta">
            {games > charted.length ? `Last ${charted.length} games · ` : ""}Scale 0 to 100% · dashed line 50%
          </div>
        </div>
      </SectionCard>

      <SectionCard title="When they whiff">
        {whiffs && captureGuarded ? (
          <>
            <div className="stat-group-grid">
              <StatCell
                label="Whiffs you punished"
                value={countOf(whiffs.capturePunished, whiffs.captureOpportunities)}
              />
              {whiffs.captureMedianReactionDelay !== null && (
                <StatCell label="Median time to punish" value={frames(whiffs.captureMedianReactionDelay)} />
              )}
            </div>
            <p className="char-note">
              Counted only when the whiff was a real opening: you were in range and able to act. Frames run from the
              start of their attack to the start of yours. 60 frames is one second.
            </p>
          </>
        ) : (
          <p className="char-note">
            {whiffs?.captureOpportunities ?? 0} punishable whiffs recorded so far. The rate is shown from{" "}
            {EVENT_SAMPLE_GUARDS.whiffCaptureMin}.
          </p>
        )}
      </SectionCard>

      <SectionCard title="When you whiff">
        {exposure.length > 0 ? (
          <>
            <DataTable colWidths={[undefined, "104px", "150px"]}>
              <thead>
                <tr>
                  <th>Move</th>
                  <th>Whiffed</th>
                  <th>Punished</th>
                </tr>
              </thead>
              <tbody>
                {exposure.map((row) => {
                  const hot = row.punished / row.opportunities > WHIFF_HOT_RATE;
                  return (
                    <tr key={row.attackLabel}>
                      <td>{moveLabel(row.attackLabel)}</td>
                      <td className="mono">{row.total}</td>
                      <td className={hot ? "mono char-tone-bad" : "mono"}>
                        {hot && <span aria-hidden="true">▼ </span>}
                        {countOf(row.punished, row.opportunities)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </DataTable>
            <p className="char-note">
              Punished is out of the whiffs the opponent could reach. ▼ marks a move punished more than 4 times in 10.
            </p>
          </>
        ) : (
          <p className="char-note">No whiffs the opponent could reach are recorded yet.</p>
        )}
      </SectionCard>

      <SectionCard title="When you hit their shield" wide>
        {shielded.length > 0 ? (
          <>
            <DataTable colWidths={[undefined, "120px", "190px", "150px"]}>
              <thead>
                <tr>
                  <th>Move</th>
                  <th>Shielded</th>
                  <th>You got punished</th>
                  <th>Average gap</th>
                </tr>
              </thead>
              <tbody>
                {shielded.map((m) => {
                  const hot = m.punishedByDefender / m.blocks > SHIELD_HOT_RATE;
                  return (
                    <tr key={m.attackLabel}>
                      <td>{moveLabel(m.attackLabel)}</td>
                      <td className="mono">{m.blocks}</td>
                      <td className={hot ? "mono char-tone-bad" : "mono"}>
                        {hot && <span aria-hidden="true">▼ </span>}
                        {countOf(m.punishedByDefender, m.blocks)}
                      </td>
                      <td className="mono">{frames(m.avgFrameGap)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </DataTable>
            <p className="char-note">
              Moves the opponent shielded {EVENT_SAMPLE_GUARDS.shieldMoveMin} or more times. The gap is how many frames
              they could act before you could. ▼ marks a move punished more than 3 times in 10.
            </p>
          </>
        ) : (
          <p className="char-note">No move of yours has been shielded {EVENT_SAMPLE_GUARDS.shieldMoveMin} times yet.</p>
        )}
      </SectionCard>
    </>
  );
}

// ── 02 Punish ────────────────────────────────────────────────────────

export interface MoveStat {
  key: string;
  label: string;
  value: number;
  suffix?: string;
}

/** Clip chips shown per move before "Show more". */
const CLIP_CHIPS_SHOWN = 8;

function clipDate(playedAt: string | null): string {
  return playedAt
    ? new Date(playedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })
    : "date unknown";
}

function MoveRow({
  character,
  stat,
  examples,
  loading,
  failed,
  games,
}: {
  character: string;
  stat: MoveStat;
  examples: CharacterTechniqueExample[] | undefined;
  loading: boolean;
  failed: boolean;
  games: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const openClip = useReplayPlayerStore((s) => s.openClip);
  const source = techniqueClipSource(stat.key);
  const playable = (examples ?? []).filter((g) => g.replayAvailable);
  const clips = playable.flatMap((game) => game.moments.map((moment) => ({ game, moment })));
  const missing = (examples ?? []).filter((g) => !g.replayAvailable && g.moments.length > 0).length;
  const shown = expanded ? clips : clips.slice(0, CLIP_CHIPS_SHOWN);

  let aside: ReactNode;
  if (stat.value <= 0) {
    aside = `None in these ${games} ${games === 1 ? "game" : "games"}.`;
  } else if (source === "none") {
    // Counted from frames or the item stream: there is no stored moment to play back.
    aside = "Count only. No clips for this stat.";
  } else if (loading) {
    aside = <span role="status">Finding clips…</span>;
  } else if (failed) {
    aside = "Clips could not be loaded.";
  } else if (clips.length === 0) {
    aside =
      missing > 0
        ? "The replay files for these clips have moved or are missing."
        : "No clips available. Older imports may need their event data rebuilt.";
  } else {
    aside = (
      <>
        <div className="highlight-chip-row">
          {shown.map(({ game, moment }) => (
            <button
              key={`${game.gameId}:${moment.id}`}
              type="button"
              className="highlight-chip highlight-chip-kill"
              onClick={() =>
                openClip(game.replayPath, moment.startFrame, moment.endFrame, character, game.opponentCharacter)
              }
              aria-label={`Watch ${stat.label} against ${game.opponentTag || game.opponentCharacter} at ${moment.timestamp}, ${clipDate(game.playedAt)}`}
              title={`vs ${game.opponentTag || game.opponentCharacter} · ${clipDate(game.playedAt)}`}
            >
              <Play size={12} aria-hidden="true" />
              <span className="highlight-chip-label">vs {game.opponentCharacter}</span>
              <span className="highlight-chip-time">{moment.timestamp}</span>
            </button>
          ))}
          {clips.length > CLIP_CHIPS_SHOWN && (
            <button type="button" className="btn btn-ghost btn-icon-small" onClick={() => setExpanded((v) => !v)}>
              {expanded ? "Show fewer" : `Show ${clips.length - CLIP_CHIPS_SHOWN} more`}
            </button>
          )}
        </div>
        {missing > 0 && (
          <p className="char-note">
            {missing} more {missing === 1 ? "game has" : "games have"} clips whose replay file has moved or is missing.
          </p>
        )}
      </>
    );
  }

  return (
    <div className="char-move">
      <div className={stat.value > 0 ? "kpi-value char-move-count" : "kpi-value char-move-count char-dim"}>
        {stat.value.toLocaleString("en-US")}
        {stat.suffix}
      </div>
      <div className="char-move-copy">
        <div className="char-move-label">{stat.label}</div>
        <p>{TECHNIQUE_EXPLANATIONS[stat.key] || "Detected across your imported games."}</p>
      </div>
      <div className="char-move-clips">{aside}</div>
    </div>
  );
}

export function PunishCards({
  character,
  games,
  averages,
  moveStats,
  profile,
}: {
  character: string;
  games: number;
  averages: { conversionRate: number | null; damagePerOpening: number | null; openingsPerKill: number | null };
  moveStats: MoveStat[];
  profile: CharacterEventProfile | null | undefined;
}) {
  const withClips = moveStats.filter((s) => s.value > 0 && techniqueClipSource(s.key) !== "none");
  const queries = useQueries({
    queries: withClips.map((stat) => ({
      queryKey: ["characterTechniqueExamples", character, stat.key],
      queryFn: () => window.clippi.getCharacterTechniqueExamples(character, stat.key),
    })),
  });
  const queryFor = (key: string) => queries[withClips.findIndex((s) => s.key === key)];
  const totalClips = queries.reduce(
    (sum, q) => sum + (q.data ?? []).filter((g) => g.replayAvailable).reduce((n, g) => n + g.moments.length, 0),
    0,
  );

  const edgeguard = profile?.recovery.edgeguard;
  const knownDepths = new Set<string>(EDGEGUARD_DEPTH_ORDER);
  const depthCells = edgeguard
    ? [
        ...EDGEGUARD_DEPTH_ORDER.map(
          (depth) => edgeguard.byDepth.find((d) => d.depth === depth) ?? { depth, total: 0, kills: 0 },
        ),
        ...edgeguard.byDepth.filter((d) => !knownDepths.has(d.depth)),
      ]
    : [];
  // The best depth is marked only when at least two depths have enough attempts to compare.
  const judged = depthCells.filter((c) => c.total >= EVENT_SAMPLE_GUARDS.edgeguardCellMin);
  const bestDepth =
    judged.length >= 2
      ? [...judged].sort((a, b) => b.kills / b.total - a.kills / a.total || b.total - a.total)[0]!
      : null;
  const bestIsClear =
    bestDepth != null && judged.filter((c) => c.kills / c.total === bestDepth.kills / bestDepth.total).length === 1;

  return (
    <>
      <SectionCard title="Off an opening" wide>
        <div className="stat-group-grid">
          <StatCell
            label="Conversion rate"
            value={averages.conversionRate != null ? `${(averages.conversionRate * 100).toFixed(0)}%` : "—"}
          />
          <StatCell
            label="Damage per opening"
            value={averages.damagePerOpening != null ? `${averages.damagePerOpening.toFixed(1)}%` : "—"}
          />
          <StatCell
            label="Openings per kill"
            value={averages.openingsPerKill != null ? averages.openingsPerKill.toFixed(1) : "—"}
          />
        </div>
        <p className="char-note">
          Each figure is the average of your {games} {games === 1 ? "game" : "games"}. Conversion rate is the share of
          openings Slippi records as a conversion.
        </p>
      </SectionCard>

      <SectionCard
        wide
        title={
          <div className="char-head">
            <div className="card-title">{character} moves</div>
            {withClips.length > 0 && (
              <div className="char-meta">
                {totalClips} {totalClips === 1 ? "clip" : "clips"}
              </div>
            )}
          </div>
        }
      >
        {moveStats.length === 0 ? (
          <p className="char-note">No character move stats yet for {character}.</p>
        ) : (
          <>
            <div className="char-moves">
              {moveStats.map((stat) => {
                const query = queryFor(stat.key);
                return (
                  <MoveRow
                    key={stat.key}
                    character={character}
                    stat={stat}
                    examples={query?.data}
                    loading={query?.isLoading ?? false}
                    failed={query?.isError ?? false}
                    games={games}
                  />
                );
              })}
            </div>
            <p className="char-note char-moves-foot">
              Each chip plays that moment with a second of lead-in. Clips come from the 30 most recent games in which
              the move was counted. Playback needs Slippi Playback Dolphin and your Melee game image, set in Settings →
              Playback.
            </p>
          </>
        )}
      </SectionCard>

      <SectionCard title="Edgeguards, by how far out you went" wide>
        {edgeguard && edgeguard.opportunities > 0 ? (
          <>
            <div className="stat-group-grid">
              {depthCells.map((cell) => (
                <StatCell
                  key={cell.depth}
                  label={depthLabel(cell.depth)}
                  value={countOf(cell.kills, cell.total)}
                  tone={bestIsClear && cell === bestDepth ? "good" : undefined}
                  dim={cell.total < EVENT_SAMPLE_GUARDS.edgeguardCellMin}
                />
              ))}
            </div>
            <p className="char-note">
              Stocks taken out of the opponent's {edgeguard.opportunities.toLocaleString("en-US")} recoveries, by the
              furthest you went.
              {edgeguard.invincibleLedgeSpans > 0
                ? ` You held the ledge while invincible on ${countOf(edgeguard.invincibleLedgeSpans, edgeguard.opportunities)}.`
                : ""}{" "}
              Dimmed cells have fewer than {EVENT_SAMPLE_GUARDS.edgeguardCellMin} attempts. These are your results, not
              a rule: going deeper is not better by itself.
            </p>
          </>
        ) : (
          <p className="char-note">No opponent recoveries are recorded yet.</p>
        )}
      </SectionCard>
    </>
  );
}

// ── 03 Under pressure ────────────────────────────────────────────────

const HABIT_FILTERS: Array<{ key: HabitFilter; label: string }> = [
  { key: "all", label: "All" },
  { key: "cornered", label: "Cornered" },
  { key: "pressured", label: "Being pressured" },
];

const GRADE_COLORS: Record<string, string> = {
  "punish-taken": "var(--win)",
  "punish-missed": "var(--loss)",
  "unsafe-challenge": "var(--caution)",
  "correct-hold": "var(--accent)",
  pressured: "var(--chart-indigo)",
  neutral: "var(--text-muted)",
};

/** Blocked moves listed under "Punishes you left on the table". */
const MISSED_PUNISH_ROWS = 3;

export function PressureCards({ profile }: { profile: CharacterEventProfile | null | undefined }) {
  const [filter, setFilter] = useState<HabitFilter>("all");
  const habits = profile?.habits ?? [];
  const situations = buildHabitSituations(habits, filter);
  const anySituation = filter === "all" ? situations.length > 0 : buildHabitSituations(habits, "all").length > 0;

  const defense = profile?.shield.defense;
  const shieldGuarded = (defense?.total ?? 0) >= EVENT_SAMPLE_GUARDS.shieldGradeMin;
  const grades = orderBy(
    (defense?.grades ?? []).filter((g) => g.count > 0),
    (g) => g.grade,
    SHIELD_GRADE_ORDER,
  );
  const missed = [...(defense?.byMove ?? [])]
    .filter((m) => m.blocks >= EVENT_SAMPLE_GUARDS.shieldMoveMin && m.punishMissed > 0)
    .sort((a, b) => b.punishMissed - a.punishMissed || a.attackLabel.localeCompare(b.attackLabel))
    .slice(0, MISSED_PUNISH_ROWS);

  return (
    <>
      <SectionCard
        wide
        title={
          <div className="char-head">
            <div className="card-title">Your options</div>
            {anySituation && (
              <PillRow className="char-filter">
                {HABIT_FILTERS.map((f) => (
                  <Pill key={f.key} active={filter === f.key} onClick={() => setFilter(f.key)}>
                    {f.label}
                  </Pill>
                ))}
              </PillRow>
            )}
          </div>
        }
      >
        {!anySituation ? (
          <p className="char-note">
            No situation has {EVENT_SAMPLE_GUARDS.habitSituationMin} recorded examples yet, which is where the options
            start being listed.
          </p>
        ) : situations.length === 0 ? (
          <p className="char-note">Not enough examples for this filter yet.</p>
        ) : (
          <>
            {situations.map((s) => (
              <div key={s.situation} className="char-situation">
                <div className="char-situation-head">
                  <h3>{situationLabel(s.situation)}</h3>
                  <div className="char-meta">{situationCount(s.situation, s.total)}</div>
                </div>
                {s.options.map((o) => {
                  const judged = o.n >= EVENT_SAMPLE_GUARDS.habitPunishedRateMin;
                  return (
                    <OptionRow
                      key={o.option}
                      label={optionLabel(o.option)}
                      badge={
                        s.readable === o.option ? (
                          <span className="badge badge-loss char-readable">
                            <Eye size={11} aria-hidden="true" />
                            Readable
                          </span>
                        ) : undefined
                      }
                      share={o.n / s.total}
                      count={countOf(o.n, s.total)}
                      outcome={judged ? `${countOf(o.punished, o.n)} punished` : "Too few to judge"}
                      hot={judged && o.punished / o.n > READABLE_PUNISHED}
                      dim={o.n < EVENT_SAMPLE_GUARDS.habitOptionMin}
                    />
                  );
                })}
              </div>
            ))}
            <p className="char-note">
              The bar is how often you pick the option. Readable means you pick it more than 4 times in 10 and it is
              punished more than half the time. Punished means you were hit or grabbed from the option's start until
              shortly after it ended. Dimmed rows have fewer than {EVENT_SAMPLE_GUARDS.habitOptionMin} examples.
            </p>
          </>
        )}
      </SectionCard>

      <SectionCard
        title={
          shieldGuarded ? `Out of shield, ${defense!.total.toLocaleString("en-US")} hits blocked` : "Out of shield"
        }
        wide
      >
        {defense && shieldGuarded ? (
          <>
            <SegmentBar
              label={`What you did after blocking, ${defense.total.toLocaleString("en-US")} hits`}
              segments={grades.map((g) => ({
                key: g.grade,
                label: gradeLabel(g.grade),
                count: g.count,
                color: GRADE_COLORS[g.grade] ?? "var(--surface-3)",
              }))}
            />
            {missed.length > 0 && (
              <div className="char-subsection">
                <h3>Punishes you left on the table</h3>
                {missed.map((m) => (
                  <div key={m.attackLabel} className="char-line">
                    <span>Their {moveLabel(m.attackLabel).toLowerCase()}</span>
                    <span className="mono char-line-detail">
                      missed {countOf(m.punishMissed, m.punishTaken + m.punishMissed)} · average gap{" "}
                      {frames(m.avgFrameGap)}
                    </span>
                  </div>
                ))}
                <p className="char-note">
                  A punish counts as available when you could act 8 or more frames before the attacker and were in grab
                  range.
                </p>
              </div>
            )}
          </>
        ) : (
          <p className="char-note">
            {defense?.total ?? 0} blocked hits recorded so far. The breakdown is shown from{" "}
            {EVENT_SAMPLE_GUARDS.shieldGradeMin}.
          </p>
        )}
      </SectionCard>
    </>
  );
}

// ── 04 Off stage ─────────────────────────────────────────────────────

export function OffstageCards({ profile }: { profile: CharacterEventProfile | null | undefined }) {
  const recovery = profile?.recovery;
  const ownSpans = recovery?.ownSpans ?? 0;
  const guarded = ownSpans >= EVENT_SAMPLE_GUARDS.recoveryRouteMin;
  const routes = orderBy(recovery?.routes ?? [], (r) => r.route, RECOVERY_ROUTE_ORDER);

  if (!recovery || !guarded) {
    return (
      <SectionCard title="Recovery route" wide>
        <p className="char-note">
          {ownSpans} {ownSpans === 1 ? "recovery" : "recoveries"} recorded so far. Routes are shown from{" "}
          {EVENT_SAMPLE_GUARDS.recoveryRouteMin}.
        </p>
      </SectionCard>
    );
  }

  const { djEarly, contested } = recovery;
  return (
    <>
      <Card className="char-panel char-panel--major">
        <div className="card-title">Recovery route</div>
        {routes.map((r) => (
          <OptionRow
            key={r.route}
            label={routeLabel(r.route)}
            share={r.total / ownSpans}
            count={countOf(r.total, ownSpans)}
            outcome={`lost the stock ${countOf(r.died, r.total)}`}
            hot={r.total > 0 && r.died / r.total > 0.5}
          />
        ))}
        <p className="char-note">High is above the ledge, mid is near ledge height, low is below it.</p>
      </Card>
      <Card className="char-panel">
        <div className="card-title">What went with it</div>
        <div className="char-stack">
          <StatCell
            label="Double jump used early"
            value={countOf(djEarly.total, ownSpans)}
            sub={
              djEarly.total > 0 ? (
                <div className={`char-cell-sub mono${djEarly.died / djEarly.total > 0.5 ? " char-tone-bad" : ""}`}>
                  {djEarly.died / djEarly.total > 0.5 && <span aria-hidden="true">▼ </span>}
                  Lost the stock on {djEarly.died} of those {djEarly.total}
                </div>
              ) : undefined
            }
          />
          <StatCell
            label="Opponent came out to challenge"
            value={countOf(contested.total, ownSpans)}
            sub={
              contested.total > 0 ? (
                <div className={`char-cell-sub mono${contested.died / contested.total > 0.5 ? " char-tone-bad" : ""}`}>
                  {contested.died / contested.total > 0.5 && <span aria-hidden="true">▼ </span>}
                  Lost the stock on {contested.died} of those {contested.total}
                </div>
              ) : undefined
            }
          />
        </div>
        <p className="char-note">
          Early means the double jump came in the first fifth of the recovery. These counts sit beside the lost stocks;
          they do not show what caused them.
        </p>
      </Card>
    </>
  );
}

// ── 05 Stocks lost ───────────────────────────────────────────────────

const VERDICT_COLORS: Record<string, string> = {
  NO_DI: "var(--caution)",
  WRONG_DI: "var(--loss)",
  OK_DI: "var(--accent)",
  GOOD_DI: "var(--win)",
  FAILED_RECOVERY: "var(--chart-indigo)",
  SD: "var(--text-muted)",
};

/** Share of lost stocks with an unspent double jump above which the cell is marked. */
const RESOURCE_FAULT_ALERT_RATE = 0.15;
const KILLER_MOVE_ROWS = 5;

export function DeathsCards({ profile }: { profile: CharacterEventProfile | null | undefined }) {
  const deaths = profile?.deaths;
  if (!deaths || deaths.total === 0) {
    return (
      <SectionCard title="DI on the hit that took the stock" wide>
        <p className="char-note">No lost stocks are recorded yet.</p>
      </SectionCard>
    );
  }

  const verdicts = orderBy(
    deaths.verdicts.filter((v) => v.count > 0),
    (v) => v.verdict,
    DI_VERDICT_ORDER,
  );
  const sdCount = deaths.verdicts.find((v) => v.verdict === "SD")?.count ?? 0;
  const resourceFaultBad = deaths.resourceFaults / deaths.total > RESOURCE_FAULT_ALERT_RATE;
  const killerMoves = deaths.killerMoves
    .filter((m) => m.count >= EVENT_SAMPLE_GUARDS.killerMoveMin)
    .slice(0, KILLER_MOVE_ROWS);
  const directions = [...deaths.directions].sort((a, b) => b.count - a.count || a.direction.localeCompare(b.direction));
  const throwRows = deaths.throwDI.filter((t) => t.total >= EVENT_SAMPLE_GUARDS.throwDirectionMin);

  return (
    <>
      <SectionCard title="DI on the hit that took the stock" wide>
        <SegmentBar
          label={`${deaths.total} stocks lost`}
          segments={verdicts.map((v) => ({
            key: v.verdict,
            label: verdictLabel(v.verdict),
            count: v.count,
            color: VERDICT_COLORS[v.verdict] ?? "var(--surface-3)",
          }))}
        />
        {deaths.total < EVENT_SAMPLE_GUARDS.deathVerdictMin && (
          <p className="char-note">
            Only {deaths.total} lost stocks so far. The split steadies from {EVENT_SAMPLE_GUARDS.deathVerdictMin}.
          </p>
        )}
        <div className="stat-group-grid char-deaths-grid">
          <StatCell
            label="Average death percent"
            value={deaths.avgDeathPercent != null ? `${Math.round(deaths.avgDeathPercent)}%` : "—"}
          />
          <StatCell
            label="Died offstage with a double jump"
            value={countOf(deaths.resourceFaults, deaths.total)}
            tone={resourceFaultBad ? "bad" : undefined}
          />
          <StatCell label="SDs" value={String(sdCount)} />
          {directions.length > 0 && (
            <div className="stat-group-cell">
              <div className="stat-group-label">Blast zone</div>
              <div className="stat-group-value stat-group-value-text mono">
                {directions.map((d) => `${directionLabel(d.direction)} ${d.count}`).join(" · ")}
              </div>
            </div>
          )}
        </div>
        <p className="char-note">
          DI is graded from your stick during the hit that sent you out. Failed recovery means no final hit: you were
          hit earlier and did not make it back.
        </p>
      </SectionCard>

      <SectionCard title="What killed you">
        {killerMoves.length > 0 ? (
          <DataTable colWidths={[undefined, "96px", "120px"]}>
            <thead>
              <tr>
                <th>Move</th>
                <th>Stocks</th>
                <th>Average %</th>
              </tr>
            </thead>
            <tbody>
              {killerMoves.map((m) => (
                <tr key={m.moveId != null ? `id-${m.moveId}` : `name-${m.moveName}`}>
                  <td>{moveLabel(m.moveName)}</td>
                  <td className="mono">{m.count}</td>
                  <td className="mono">{m.avgDeathPercent != null ? `${Math.round(m.avgDeathPercent)}%` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </DataTable>
        ) : (
          <p className="char-note">No move has taken {EVENT_SAMPLE_GUARDS.killerMoveMin} of your stocks yet.</p>
        )}
      </SectionCard>

      <SectionCard title="DI on throws">
        {throwRows.length > 0 ? (
          <>
            {throwRows.map((t) => {
              const hot = t.noDI / t.total > 0.5;
              return (
                <div key={t.direction} className="char-option char-option--throw">
                  <div className="char-option-label">{moveLabel(`${t.direction} throw`)}</div>
                  <WinrateBar value={t.noDI / t.total} />
                  <div className={`char-option-outcome mono${hot ? " char-tone-bad" : ""}`}>
                    {hot && <span aria-hidden="true">▼ </span>}
                    no DI on {countOf(t.noDI, t.total)}
                  </div>
                </div>
              );
            })}
            <p className="char-note">Throws where no stick direction was held before the release.</p>
          </>
        ) : (
          <p className="char-note">
            No throw direction has {EVENT_SAMPLE_GUARDS.throwDirectionMin} recorded throws yet.
          </p>
        )}
      </SectionCard>
    </>
  );
}

// ── 06 Stages and matchups ───────────────────────────────────────────

function RecordList({ title, rows, trustMin }: { title: string; rows: RecordRow[]; trustMin: number }) {
  const sorted = [...rows].sort((a, b) => b.gamesPlayed - a.gamesPlayed || a.name.localeCompare(b.name));
  return (
    <SectionCard title={title}>
      {sorted.length === 0 ? (
        <p className="char-note">No games recorded yet.</p>
      ) : (
        sorted.map((r) => {
          const decided = r.wins + r.losses;
          const rate = winRateOf(r);
          return (
            <div key={r.name} className={r.gamesPlayed < trustMin ? "winrate-row char-dim" : "winrate-row"}>
              <span className="winrate-row-label char-record-name" title={r.name}>
                {r.name}
              </span>
              <div
                className="char-record-bar"
                role="img"
                aria-label={`${r.name}: ${r.wins} wins, ${r.losses} losses${decided > 0 ? `, ${(rate * 100).toFixed(0)}%` : ""}`}
              >
                <WinrateBar value={rate} marked />
              </div>
              <span className="winrate-row-record">
                {r.wins}–{r.losses}
              </span>
              <span className="winrate-row-value">{decided > 0 ? `${(rate * 100).toFixed(0)}%` : "—"}</span>
            </div>
          );
        })
      )}
    </SectionCard>
  );
}

export function MatchupCards({ stages, matchups }: { stages: RecordRow[]; matchups: RecordRow[] }) {
  return (
    <>
      <RecordList title="Stages" rows={stages} trustMin={STAGE_TRUST_MIN} />
      <RecordList title="Matchups" rows={matchups} trustMin={MATCHUP_TRUST_MIN} />
    </>
  );
}

// ── Career totals ────────────────────────────────────────────────────

export function TotalsStrip({
  character,
  profile,
}: {
  character: string;
  profile: CharacterEventProfile | null | undefined;
}) {
  const trivia = profile?.trivia;
  if (!trivia || trivia.totalPlaytimeSeconds === 0) return null;
  const totals: Array<[string, string]> = [["Time played", fmtDuration(trivia.totalPlaytimeSeconds)]];
  if (trivia.totalDamageDealt > 0) {
    totals.push(["Damage dealt", `${Math.round(trivia.totalDamageDealt).toLocaleString("en-US")}%`]);
  }
  if (trivia.airtimeSeconds > 0) totals.push(["Time in the air", fmtDuration(trivia.airtimeSeconds)]);
  totals.push(["Wavedashes", trivia.totalWavedashes.toLocaleString("en-US")]);
  totals.push(["SDs", trivia.sdCount.toLocaleString("en-US")]);
  totals.push(["Wins without losing a stock", trivia.fourStockWins.toLocaleString("en-US")]);
  if (trivia.longestGameSeconds != null && trivia.longestGameSeconds > 0) {
    totals.push(["Longest game", fmtDuration(trivia.longestGameSeconds)]);
  }
  return (
    <Card className="char-totals">
      <div className="card-title">All time as {character}</div>
      <div className="stat-group-grid">
        {totals.map(([label, value]) => (
          <StatCell key={label} label={label} value={value} />
        ))}
      </div>
    </Card>
  );
}
