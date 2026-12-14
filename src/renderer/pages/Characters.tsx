import { CHARACTER_STAT_LABELS } from "../../characterStatLabels";
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { motion } from "framer-motion";
import { useLocation } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import {
  useCharacterList,
  useCharacterMatchups,
  useCharacterSignatureStats,
  useCharacterGameStats,
  useCharacterStageStats,
  useCharacterEventProfile,
} from "../hooks/queries";
import "../styles/character-detail.css";
import { Card } from "../components/ui/Card";
import { WinrateBar } from "../components/ui/WinrateBar";
import { EmptyState } from "../components/ui/EmptyState";
import { computeRadarStats, type RadarGameStats } from "../radarStats";
import { CharacterCardImage } from "../components/CharacterArt";
import { CHARACTER_IMAGE_URLS, CHARACTER_META, DEFAULT_META } from "../characterMeta";
import { CHARACTER_SECTIONS, type CharacterSectionId } from "../../characterRead";
import { CharacterIdentity, FormRadarCard, ReadCard } from "./characters/CharacterTop";
import {
  DeathsCards,
  MatchupCards,
  NeutralCards,
  OffstageCards,
  PressureCards,
  PunishCards,
  SectionShell,
  TotalsStrip,
} from "./characters/CharacterSections";
import {
  MATCHUP_TRUST_MIN,
  STAGE_TRUST_MIN,
  average,
  deathsLede,
  matchupsLede,
  metricValues,
  neutralLede,
  offstageLede,
  pressureLede,
  punishLede,
  type CharacterGameRow,
  type RecordRow,
} from "./characters/ledes";
import { accentVars } from "./characters/shared";

const CoachingModal = lazy(() => import("../components/CoachingModal").then((m) => ({ default: m.CoachingModal })));

// ── Types ────────────────────────────────────────────────────────────

interface SignatureStat {
  key: string;
  label: string;
  value: number;
  perGame?: number;
  suffix?: string;
  highlight?: boolean;
  tip?: string;
}

interface CharacterSummary {
  gamesPlayed?: number;
  wins?: number;
  losses?: number;
  winRate?: number;
}

// ── Aggregate signature stats across games ──────────────────────────

function aggregateSignatureStats(rawStats: any[], characterName?: string): SignatureStat[] {
  if (rawStats.length === 0) return [];

  const character = characterName ?? rawStats[0]?.character;
  if (!character) return [];

  const totals: Record<string, number> = {};
  for (const game of rawStats) {
    for (const [key, val] of Object.entries(game)) {
      if (key === "character") continue;
      if (typeof val === "number") {
        totals[key] = (totals[key] ?? 0) + val;
      }
    }
  }

  const charLabels = CHARACTER_STAT_LABELS[character];
  if (!charLabels) return [];

  // For max-type stats, take the max instead of sum
  const MAX_STATS = new Set(["longestBairString"]);
  for (const key of MAX_STATS) {
    if (totals[key] !== undefined) {
      totals[key] = Math.max(...rawStats.map((g: any) => g[key] ?? 0));
    }
  }

  return Object.entries(charLabels)
    .filter(([key]) => totals[key] !== undefined)
    .map(([key, meta]) => {
      const total = totals[key]!;
      const item: SignatureStat = { key, label: meta.label, value: total };
      if (meta.suffix !== undefined) item.suffix = meta.suffix;
      if (meta.highlight !== undefined) item.highlight = meta.highlight;
      return item;
    });
}

// ── Page ─────────────────────────────────────────────────────────────

export function Characters({ refreshKey: _ }: { refreshKey: number }) {
  const { data: list = [], isLoading, isError } = useCharacterList();
  // The Dashboard's best-character panel links straight to a character: navigate("/characters", { state: { character } }).
  const location = useLocation();
  const [selected, setSelected] = useState<string | null>(() => {
    const requested = (location.state as { character?: unknown } | null)?.character;
    return typeof requested === "string" && requested in CHARACTER_META ? requested : null;
  });
  // The tile under the pointer or keyboard focus: the only one whose animated wireframe plays.
  const [hotTile, setHotTile] = useState<string | null>(null);

  useEffect(() => {
    const listener = (e: Event) => {
      const detail = (e as CustomEvent).detail as { page?: string } | undefined;
      if (detail?.page === "characters") setSelected(null);
    };
    window.addEventListener("nav:reactivate", listener);
    return () => window.removeEventListener("nav:reactivate", listener);
  }, []);

  if (selected) {
    return (
      <CharacterDetail
        character={selected}
        summary={list.find((item) => item.character === selected)}
        onBack={() => setSelected(null)}
      />
    );
  }

  if (isLoading) {
    return (
      <div className="loading">
        <div className="spinner loading-spinner" />
        Loading characters…
      </div>
    );
  }

  if (isError) {
    return (
      <div className="page-header">
        <div>
          <h1>Characters</h1>
          <p style={{ color: "var(--loss)" }}>Couldn't load character stats. Try reopening this page.</p>
        </div>
      </div>
    );
  }

  const allCharacters = Object.keys(CHARACTER_META);
  const playedCount = list.filter((c) => (c.gamesPlayed ?? 0) > 0).length;
  const merged = allCharacters
    .map((name) => {
      const found = list.find((c) => c.character === name);
      return (
        found ?? {
          character: name,
          gamesPlayed: 0,
          wins: 0,
          losses: 0,
          winRate: 0,
        }
      );
    })
    .sort((a, b) => (b.gamesPlayed ?? 0) - (a.gamesPlayed ?? 0));

  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}>
      <div className="page-header">
        <div>
          <h1>Characters</h1>
          <p>
            {playedCount} of {allCharacters.length} played
          </p>
        </div>
      </div>
      <div className="characters-grid">
        {merged.map((c) => {
          const meta = CHARACTER_META[c.character] ?? DEFAULT_META;
          const games = c.gamesPlayed ?? 0;
          const wins = c.wins ?? 0;
          const losses = c.losses ?? 0;
          const wr = c.winRate ?? (wins + losses > 0 ? wins / (wins + losses) : 0);
          const unplayed = games === 0;
          return (
            <button
              key={c.character}
              className={`card character-tile${unplayed ? " character-tile-unplayed" : ""}`}
              onClick={() => setSelected(c.character)}
              onPointerEnter={() => setHotTile(c.character)}
              onPointerLeave={() => setHotTile((hot) => (hot === c.character ? null : hot))}
              onFocus={() => setHotTile(c.character)}
              onBlur={() => setHotTile((hot) => (hot === c.character ? null : hot))}
            >
              <div className="character-tile-art">
                {CHARACTER_IMAGE_URLS[c.character] ? (
                  <CharacterCardImage
                    character={c.character}
                    idle={!unplayed}
                    scanColor={meta.color}
                    playing={hotTile === c.character}
                  />
                ) : (
                  <div className="character-tile-emoji">{meta.emoji}</div>
                )}
              </div>
              <div className="character-tile-info">
                <div className="character-tile-name" style={{ color: meta.color }}>
                  {c.character}
                </div>
                <div className="character-tile-record">
                  {unplayed ? (
                    <span style={{ color: "var(--text-muted)" }}>No games yet</span>
                  ) : (
                    <>
                      <span style={{ color: "var(--win)" }}>{wins}W</span>-
                      <span style={{ color: "var(--loss)" }}>{losses}L</span> &middot; {games} games
                    </>
                  )}
                </div>
                <WinrateBar value={wr} marked />
              </div>
            </button>
          );
        })}
      </div>
    </motion.div>
  );
}

function CharacterDetail({
  character,
  summary,
  onBack,
}: {
  character: string;
  summary?: CharacterSummary;
  onBack: () => void;
}) {
  const meta = CHARACTER_META[character] ?? DEFAULT_META;
  const { data: matchupData } = useCharacterMatchups(character);
  const { data: stageData } = useCharacterStageStats(character);
  const { data: signature } = useCharacterSignatureStats(character);
  const { data: gameStats, isLoading: statsLoading } = useCharacterGameStats(character);
  const { data: profile } = useCharacterEventProfile(character);
  const [coachOpen, setCoachOpen] = useState(false);

  // Newest first, as getCharacterGameStats returns them.
  const gameRows = useMemo<CharacterGameRow[]>(() => (Array.isArray(gameStats) ? gameStats : []), [gameStats]);
  const totalGames = gameRows.length;
  const radarRows = gameRows as unknown as RadarGameStats[];
  const radarStats = useMemo(() => computeRadarStats(radarRows), [radarRows]);

  const figures = useMemo(() => {
    const oldestFirst = [...gameRows].reverse();
    const neutral = metricValues(oldestFirst, "neutralWinRate");
    return {
      neutralOldestFirst: neutral,
      neutral: average(neutral),
      conversionRate: average(metricValues(oldestFirst, "conversionRate")),
      damagePerOpening: average(metricValues(oldestFirst, "avgDamagePerOpening")),
      openingsPerKill: average(metricValues(oldestFirst, "openingsPerKill")),
    };
  }, [gameRows]);

  const signatureStats = useMemo<SignatureStat[]>(() => {
    if (!signature) return [];
    const rawArray = Array.isArray(signature) ? (signature as any[]) : [];
    return aggregateSignatureStats(rawArray, character);
  }, [signature, character]);

  const stages = useMemo<RecordRow[]>(
    () =>
      ((stageData ?? []) as Array<{ stage: string; gamesPlayed: number; wins: number; losses: number }>)
        .filter((s) => (s.gamesPlayed ?? 0) > 0)
        .map((s) => ({ name: s.stage, gamesPlayed: s.gamesPlayed, wins: s.wins, losses: s.losses })),
    [stageData],
  );
  const matchups = useMemo<RecordRow[]>(
    () =>
      (
        (matchupData ?? []) as Array<{ opponentCharacter: string; gamesPlayed: number; wins: number; losses: number }>
      ).map((m) => ({ name: m.opponentCharacter, gamesPlayed: m.gamesPlayed ?? 0, wins: m.wins, losses: m.losses })),
    [matchupData],
  );

  const jumpTo = useCallback((section: CharacterSectionId) => {
    document.getElementById(`char-${section}`)?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, []);

  const backButton = (
    <button className="btn btn-ghost" type="button" onClick={onBack}>
      <ArrowLeft size={14} aria-hidden="true" /> Characters
    </button>
  );

  // Unplayed character: no stats to show and nothing useful to coach on.
  // Render an empty state and skip the coaching button and the read, so no AI
  // call is ever spent on a character with zero games.
  if (!statsLoading && totalGames === 0) {
    return (
      <div className="char-page">
        <div className="char-topbar">{backButton}</div>
        <Card tone="chrome-plate">
          <EmptyState
            icon={
              CHARACTER_IMAGE_URLS[character] ? (
                <CharacterCardImage character={character} variant="portrait" color={meta.color} />
              ) : (
                meta.emoji
              )
            }
            title={`No ${character} games yet`}
            sub={`You have not played ${character} yet. Import replays to see stats and matchups.`}
          />
        </Card>
      </div>
    );
  }

  if (statsLoading) {
    return (
      <div className="char-page" aria-busy="true">
        <div className="char-topbar">{backButton}</div>
        <div className="card dash-skeleton-card" aria-hidden="true">
          <span className="anim-shimmer skeleton-line" style={{ width: 160 }} />
          <span className="anim-shimmer skeleton-line" style={{ width: "62%" }} />
          <span className="anim-shimmer skeleton-line" style={{ width: "48%" }} />
        </div>
      </div>
    );
  }

  const summaryGames = summary?.gamesPlayed ?? totalGames;
  const ledes: Record<CharacterSectionId, string | null> = {
    neutral: neutralLede(figures.neutral, profile?.whiffs.exposure),
    punish: punishLede(figures.openingsPerKill, totalGames, profile?.conversions.killMoves),
    pressure: pressureLede(profile?.habits),
    offstage: offstageLede(profile?.recovery),
    deaths: deathsLede(profile?.deaths),
    matchups: matchupsLede(summaryGames, matchups, stages),
  };
  const lostStocks = profile?.deaths.total ?? 0;
  const ownRecoveries = profile?.recovery.ownSpans ?? 0;
  const descriptions: Record<CharacterSectionId, string> = {
    neutral: "Who gets the first hit, and what happens when an attack misses or lands on shield.",
    punish:
      "What you do with an opening, the combos you land, and how you finish off stage. Every clip is one click from here.",
    pressure:
      "What you pick when you are knocked down, on the ledge or in shield, and how often each pick gets punished.",
    offstage: `Your ${ownRecoveries.toLocaleString("en-US")} ${ownRecoveries === 1 ? "recovery" : "recoveries"}: the route you took and what it cost.`,
    deaths: `The ${lostStocks.toLocaleString("en-US")} ${lostStocks === 1 ? "stock" : "stocks"} you lost as ${character}: the hit, your DI on it, and what you still had.`,
    matchups: `Dimmed rows have fewer than ${STAGE_TRUST_MIN} games on a stage or ${MATCHUP_TRUST_MIN} in a matchup.`,
  };
  const cards: Record<CharacterSectionId, ReactNode> = {
    neutral: (
      <NeutralCards neutralOldestFirst={figures.neutralOldestFirst} avgNeutral={figures.neutral} profile={profile} />
    ),
    punish: (
      <PunishCards
        character={character}
        games={totalGames}
        averages={{
          conversionRate: figures.conversionRate,
          damagePerOpening: figures.damagePerOpening,
          openingsPerKill: figures.openingsPerKill,
        }}
        moveStats={signatureStats}
        profile={profile}
      />
    ),
    pressure: <PressureCards profile={profile} />,
    offstage: <OffstageCards profile={profile} />,
    deaths: <DeathsCards profile={profile} />,
    matchups: <MatchupCards stages={stages} matchups={matchups} />,
  };

  return (
    <motion.div className="char-page" style={accentVars(meta.color, meta.glowColor)}>
      <div className="char-topbar">
        {backButton}
        <button className="btn btn-primary" type="button" onClick={() => setCoachOpen(true)}>
          Get coaching
        </button>
      </div>

      <CharacterIdentity
        character={character}
        color={meta.color}
        glowColor={meta.glowColor}
        emoji={meta.emoji}
        games={summaryGames}
        wins={summary?.wins ?? 0}
        losses={summary?.losses ?? 0}
        rows={gameRows}
      />

      <div className="char-row">
        <ReadCard character={character} games={totalGames} onJump={jumpTo} />
        <FormRadarCard
          character={character}
          color={meta.color}
          glowColor={meta.glowColor}
          stats={radarStats}
          games={radarRows}
        />
      </div>

      {/* Links that scroll: every section is on the page, nothing is hidden behind a tab. */}
      <nav className="char-rail" aria-label="Sections">
        {CHARACTER_SECTIONS.map((section, i) => (
          <button key={section.id} type="button" className="btn btn-ghost" onClick={() => jumpTo(section.id)}>
            {String(i + 1).padStart(2, "0")} {section.title}
          </button>
        ))}
      </nav>

      {CHARACTER_SECTIONS.map((section, i) => (
        <SectionShell
          key={section.id}
          id={section.id}
          number={String(i + 1).padStart(2, "0")}
          title={section.title}
          lede={ledes[section.id]}
          description={descriptions[section.id]}
        >
          {cards[section.id]}
        </SectionShell>
      ))}

      <TotalsStrip character={character} profile={profile} />

      {coachOpen && (
        <Suspense fallback={null}>
          <CoachingModal
            isOpen
            onClose={() => setCoachOpen(false)}
            scope="character"
            id={character}
            title={`${character} coaching`}
            replayPath=""
          />
        </Suspense>
      )}
    </motion.div>
  );
}
