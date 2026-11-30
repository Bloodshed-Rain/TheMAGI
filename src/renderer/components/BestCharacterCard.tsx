import { useEffect, useId, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { MotionStyle } from "framer-motion";
import { Info } from "lucide-react";
import { Card } from "./ui/Card";
import { useCharacterList } from "../hooks/queries";
import { CharacterCardImage } from "./CharacterArt";
import { CHARACTER_IMAGE_URLS, CHARACTER_META, DEFAULT_META } from "../characterMeta";
import {
  BEST_CHARACTER_MIN_DECIDED_GAMES,
  closestToQualifying,
  compareToOtherCharacters,
  describeStandouts,
  rankCharactersByRecord,
  sumCharacterTotals,
  type CharacterRecord,
  type CharacterTotals,
  type StandoutMeasure,
} from "../../bestCharacter";

/** Row of window.clippi.getCharacterList (db.ts CharacterOverview), as far as this card reads it. */
type CharacterRow = CharacterRecord & Partial<CharacterTotals> & { gamesPlayed?: number };

const count = (n: number) => Math.round(n).toLocaleString("en-US");

function measureValue(m: StandoutMeasure, value: number): string {
  return m.unit === "rate" ? `${(value * 100).toFixed(1)}%` : value.toFixed(1);
}

/** The counts behind this character's side of a measure: "743 of 10,031" for a rate, "over 12,345 openings" for damage. */
function measureSample(m: StandoutMeasure): string {
  return m.unit === "rate" ? `${count(m.num)} of ${count(m.den)}` : `over ${count(m.den)} openings`;
}

function StandoutRow({ kind, measure }: { kind: "good" | "work"; measure: StandoutMeasure }) {
  return (
    <div className="dash-best-row">
      <div className="dash-best-row-copy">
        <span className={`dash-best-row-eyebrow dash-best-row-eyebrow--${kind}`}>
          <span aria-hidden="true">{kind === "good" ? "▲ " : "▼ "}</span>
          {kind === "good" ? "Does well" : "Work on"}
        </span>
        <span className="dash-best-row-label">{measure.label}</span>
        <span className="dash-best-row-detail mono">
          {measureSample(measure)} · other characters {measureValue(measure, measure.otherValue)}
        </span>
      </div>
      <span className="dash-best-row-value mono">{measureValue(measure, measure.value)}</span>
    </div>
  );
}

/**
 * Dashboard panel: the wireframe of the character the whole record ranks best,
 * and what that character does better and worse than the player's others.
 * Definitions live in src/bestCharacter.ts.
 */
export function BestCharacterCard({ refreshKey }: { refreshKey: number }) {
  const navigate = useNavigate();
  const { data, isLoading, refetch } = useCharacterList();
  const [noteOpen, setNoteOpen] = useState(false);
  const noteId = useId();

  useEffect(() => {
    refetch();
  }, [refreshKey, refetch]);

  const rows = useMemo<CharacterRow[]>(() => (Array.isArray(data) ? (data as CharacterRow[]) : []), [data]);
  const ranked = useMemo(() => rankCharactersByRecord(rows), [rows]);
  const best = ranked[0] ?? null;

  const comparison = useMemo(() => {
    if (!best) return null;
    const mine = rows.filter((r) => r.character === best.character);
    const others = rows.filter((r) => r.character !== best.character);
    return {
      result: compareToOtherCharacters(sumCharacterTotals(mine), sumCharacterTotals(others)),
      otherGames: others.reduce((sum, r) => sum + (r.gamesPlayed ?? 0), 0),
    };
  }, [best, rows]);

  if (isLoading) {
    return (
      <div className="card dash-best dash-skeleton-card" aria-hidden="true">
        <span className="anim-shimmer skeleton-line" style={{ width: 120 }} />
        <span className="anim-shimmer skeleton-line" style={{ width: "62%" }} />
      </div>
    );
  }

  if (!best) {
    const closest = closestToQualifying(rows);
    return (
      <Card title="Best character" className="dash-best">
        <p className="dash-best-sentence">
          No character has {BEST_CHARACTER_MIN_DECIDED_GAMES} decided games yet, so there is no best character to name.
          {closest
            ? ` Closest: ${closest.character} with ${closest.decidedGames} of ${BEST_CHARACTER_MIN_DECIDED_GAMES}.`
            : ""}
        </p>
      </Card>
    );
  }

  const { character } = best;
  const meta = CHARACTER_META[character] ?? DEFAULT_META;
  const hasArt = Boolean(CHARACTER_IMAGE_URLS[character]);
  const strongest = comparison?.result.strongest ?? null;
  const weakest = comparison?.result.weakest ?? null;
  const sentence = comparison ? describeStandouts(comparison.result) : "";
  const compared = (comparison?.result.measures.length ?? 0) > 0;
  const comparedNote = compared
    ? `Strengths and weaknesses compare your ${character} totals with your ${count(comparison?.otherGames ?? 0)} games on other characters.`
    : `There are not enough games on other characters yet to show what ${character} does better or worse than the rest.`;

  return (
    <Card className="dash-best" style={{ "--char-color": meta.color, "--char-glow": meta.glowColor } as MotionStyle}>
      <div className="dash-card-head">
        <div className="card-title">Best character</div>
        <div className="dash-card-actions">
          <button
            type="button"
            className="btn btn-ghost btn-icon-small"
            aria-label="How best character is chosen"
            aria-expanded={noteOpen}
            aria-controls={noteId}
            onClick={() => setNoteOpen((open) => !open)}
          >
            <Info size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-icon-small dash-link-btn"
            onClick={() => navigate("/characters", { state: { character } })}
          >
            Open {character} →
          </button>
        </div>
      </div>

      <p id={noteId} className="dash-best-note" hidden={!noteOpen}>
        Best means the highest win rate after discounting small samples, among characters with{" "}
        {BEST_CHARACTER_MIN_DECIDED_GAMES}+ decided games (
        {ranked.length === 1 ? `only ${character} qualifies` : `${ranked.length} qualify`}). {comparedNote}
      </p>

      <div className="dash-best-figure" aria-hidden="true">
        {hasArt ? (
          <div className="character-hero-art-xl dash-best-art">
            <CharacterCardImage character={character} variant="portrait" color={meta.color} idle />
          </div>
        ) : (
          <div className="dash-best-emoji">{meta.emoji}</div>
        )}
      </div>

      <div className="dash-best-copy">
        <h2 className="dash-best-name">{character}</h2>
        <div className="dash-best-record mono">
          <span className="dash-best-wins">{count(best.wins)}W</span>–
          <span className="dash-best-losses">{count(best.losses)}L</span> · {(best.winRate * 100).toFixed(1)}% of{" "}
          {count(best.decidedGames)}
        </div>
      </div>

      {strongest || weakest ? (
        <div className="dash-best-rows">
          {strongest && <StandoutRow kind="good" measure={strongest} />}
          {weakest && <StandoutRow kind="work" measure={weakest} />}
        </div>
      ) : (
        <p className="dash-best-sentence">{compared ? sentence : comparedNote}</p>
      )}
    </Card>
  );
}
