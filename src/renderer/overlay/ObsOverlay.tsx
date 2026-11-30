import type { CSSProperties, ReactNode } from "react";
import Markdown from "react-markdown";
import type { CornermanLiveStatId } from "../../cornermanLiveStats";
import { shouldShowCornermanLiveAlert } from "../../cornermanPopupSettings";
import {
  MAX_OBS_ALERT_POPUPS,
  MAX_OBS_SIDEBAR_ALERTS,
  OBS_ALERT_POPUP_MS,
  OBS_ALERT_SIDEBAR_MS,
  OBS_OVERLAY_MODULES,
  OBS_SIDEBAR_DESIGN_WIDTH,
  obsAlertText,
  obsAlertTone,
  obsSetHasContent,
  obsSetMatchup,
  obsStatGrid,
  obsStatTiles,
  obsVisibleSidebarPanels,
  shouldShowObsAlert,
  type ObsAlertLevel,
  type ObsOverlayModule,
} from "../../obsOverlay";
import { PLAY_PANELS, type PlayPanel } from "../../playMode";
import { playRecordStreakText } from "../../playRecord";
import { WireframeController } from "../components/controller/WireframeController";
import { useObsOverlayFeed, type ObsAlertOptions, type ObsOverlayFeed, type ObsShownAlert } from "./useObsOverlayFeed";

export interface ObsOverlayProps {
  module: ObsOverlayModule;
  /** Origin of the overlay server; empty when this page was served by it. */
  api: string;
  /** Draw a dark backing behind the content, for busy footage. */
  panel: boolean;
  align: "left" | "center" | "right";
  /** Alert popups only: stack from the bottom of the source. */
  bottom: boolean;
  /** Stats named on the URL; null uses the ones chosen in Play Mode. */
  statIds: CornermanLiveStatId[] | null;
  /** Alert popups only: which alerts pop up. */
  alertLevel: ObsAlertLevel;
}

function Record({ feed }: { feed: ObsOverlayFeed }) {
  const record = feed.record;
  if (!record) return null;
  if (!record.identified)
    return <p className="obs-note">Set your connect code or tag in MAGI (Settings → Profile) to count results.</p>;
  const streakText = playRecordStreakText(record.streak);
  return (
    <>
      <div
        className="obs-score"
        role="img"
        aria-label={`${record.wins} ${record.wins === 1 ? "win" : "wins"}, ${record.losses} ${record.losses === 1 ? "loss" : "losses"}`}
      >
        <div className="obs-side is-win">
          <strong>{record.wins}</strong>
          <small>{record.wins === 1 ? "Win" : "Wins"}</small>
        </div>
        <span aria-hidden="true">–</span>
        <div className="obs-side is-loss">
          <strong>{record.losses}</strong>
          <small>{record.losses === 1 ? "Loss" : "Losses"}</small>
        </div>
      </div>
      {record.streak && streakText && <p className={`obs-streak is-${record.streak.type}`}>{streakText}</p>}
    </>
  );
}

/** `rows` adds what the sidebar module lists under the score: games in the set and each player's character. */
function SetScore({ feed, rows = false }: { feed: ObsOverlayFeed; rows?: boolean }) {
  const set = feed.set;
  const matchup = obsSetMatchup(feed.stats);
  // Nothing to say until a live session has an opponent or a game in progress.
  if (!set || !obsSetHasContent(feed)) return null;
  return (
    <>
      <div className="obs-score is-set" role="img" aria-label={`Set score ${set.wins} to ${set.losses}`}>
        <strong>{set.wins}</strong>
        <span aria-hidden="true">–</span>
        <strong>{set.losses}</strong>
      </div>
      {set.opponentTag && <p className="obs-opponent">vs {set.opponentTag}</p>}
      {rows ? (
        <>
          <p className="obs-caption">
            {set.gamesCount} {set.gamesCount === 1 ? "game" : "games"} in current set
          </p>
          {matchup &&
            [matchup.you, matchup.opponent].map((player, index) => (
              <div key={index} className="obs-row">
                <strong>{player.tag || player.character}</strong>
                {player.tag && <span>{player.character}</span>}
              </div>
            ))}
        </>
      ) : (
        matchup && (
          <p className="obs-matchup">
            {matchup.you.character} <span>vs</span> {matchup.opponent.character}
          </p>
        )
      )}
    </>
  );
}

/** `columns` fixes the grid (the sidebar always uses two); otherwise it follows the number of stats. */
function Stats({
  feed,
  statIds,
  columns,
}: {
  feed: ObsOverlayFeed;
  statIds: CornermanLiveStatId[] | null;
  columns?: number;
}) {
  const tiles = obsStatTiles(feed.stats, statIds ?? feed.statIds);
  if (!tiles.length) return null;
  const grid = columns ? { columns, scale: 1 } : obsStatGrid(tiles.length);
  return (
    <>
      <div
        className="obs-stats"
        style={{ "--obs-columns": grid.columns, "--obs-stat-scale": grid.scale } as CSSProperties}
      >
        {tiles.map((tile) => (
          <div key={tile.id} className="obs-stat">
            <strong>{tile.value}</strong>
            <small>{tile.label}</small>
          </div>
        ))}
      </div>
      {feed.stats?.phase === "ended" && <p className="obs-phase">Final</p>}
    </>
  );
}

function Alert({ alert }: { alert: ObsShownAlert }) {
  const { title, body } = obsAlertText(alert.event);
  return (
    <article
      className={`obs-alert is-${obsAlertTone(alert.event)} is-${alert.event.importance}${alert.leaving ? " is-leaving" : ""}`}
    >
      <header>
        <strong>{title}</strong>
        <span>{alert.event.timestamp}</span>
      </header>
      <p>{body}</p>
    </article>
  );
}

function sidebarPanel(id: PlayPanel, feed: ObsOverlayFeed, statIds: CornermanLiveStatId[] | null): ReactNode {
  switch (id) {
    case "record":
      return <Record feed={feed} />;
    case "inputs":
      return <WireframeController input={feed.input} />;
    case "set":
      return <SetScore feed={feed} rows />;
    case "stats":
      return <Stats feed={feed} statIds={statIds} columns={2} />;
    case "trends":
      return (
        feed.trends && (
          <>
            <p className="obs-caption">{feed.trends.caption}</p>
            {feed.trends.rows.map((row) => (
              <div key={row.key} className="obs-metric">
                <div className="obs-row">
                  <span>{row.label}</span>
                  <strong>{row.value}</strong>
                </div>
                <small>{row.previous == null ? "Baseline pending" : `Previously ${row.previous}`}</small>
              </div>
            ))}
          </>
        )
      );
    case "focus":
      return <p className="obs-focus">{feed.focus}</p>;
    case "coaching":
      return (
        <>
          {feed.alerts.length > 0 && (
            <div className="obs-alerts">
              {feed.alerts.map((alert) => (
                <Alert key={alert.id} alert={alert} />
              ))}
            </div>
          )}
          {feed.card && (
            <>
              <p className="obs-caption">
                Game {feed.card.gameNumber} · {feed.card.opponentTag}
              </p>
              <div className="obs-card-text">
                <Markdown>{feed.card.text}</Markdown>
              </div>
            </>
          )}
        </>
      );
    default:
      return null;
  }
}

/** The Cornerman module lists the alerts the window's own setting allows, for as long as the window does. */
const SIDEBAR_ALERTS: ObsAlertOptions = {
  lifetimeMs: OBS_ALERT_SIDEBAR_MS,
  max: MAX_OBS_SIDEBAR_ALERTS,
  order: "newest-first",
  accept: (event, state) => shouldShowCornermanLiveAlert(state.sidebars?.liveAlerts ?? "off", event.importance),
};

/** One MAGI overlay, drawn to fill an OBS browser source of any size. */
export function ObsOverlay({ module, api, panel, align, bottom, statIds, alertLevel }: ObsOverlayProps) {
  const side = module === "left" || module === "right" ? module : null;
  const feed = useObsOverlayFeed(
    api,
    module,
    side
      ? SIDEBAR_ALERTS
      : module === "alerts"
        ? {
            lifetimeMs: OBS_ALERT_POPUP_MS,
            max: MAX_OBS_ALERT_POPUPS,
            order: "oldest-first",
            accept: (event) => shouldShowObsAlert(event, alertLevel),
          }
        : undefined,
  );
  // While MAGI is closed the source stays empty instead of showing stale numbers.
  if (!feed.connected) return null;

  if (side) {
    const sidebar = feed.sidebars?.[side];
    if (!sidebar) return null;
    return (
      <main
        className={`obs-sidebar${panel ? " is-panel" : ""}`}
        style={{ "--obs-side-w": OBS_SIDEBAR_DESIGN_WIDTH } as CSSProperties}
      >
        {obsVisibleSidebarPanels(side, feed, feed.alerts.length, statIds).map((id) => (
          <section key={id} className={`obs-card obs-card-${id}`}>
            <h2>{PLAY_PANELS[id]}</h2>
            {sidebarPanel(id, feed, statIds)}
          </section>
        ))}
      </main>
    );
  }

  const { width, height } = OBS_OVERLAY_MODULES[module];
  return (
    <main
      className={`obs obs-${module} is-${align}${panel ? " is-panel" : ""}${bottom ? " is-bottom" : ""}`}
      style={{ "--obs-w": width, "--obs-h": height } as CSSProperties}
    >
      <div className="obs-body">
        {module === "record" && <Record feed={feed} />}
        {module === "set" && <SetScore feed={feed} />}
        {module === "stats" && <Stats feed={feed} statIds={statIds} />}
        {module === "inputs" && <WireframeController input={feed.input} />}
        {module === "alerts" && feed.alerts.map((alert) => <Alert key={alert.id} alert={alert} />)}
      </div>
    </main>
  );
}
