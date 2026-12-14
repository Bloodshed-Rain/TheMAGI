import { useDeferredValue, useEffect, useMemo } from "react";
import { FILTER_CHARACTERS, GAME_RESULT_TYPES, HIGHLIGHT_FILTERS, HIGHLIGHT_GROUPS } from "../../highlightFilters";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useLibraryGames } from "../hooks/queries";
import { Card } from "../components/ui/Card";
import { DataTable } from "../components/ui/DataTable";
import { KPI } from "../components/ui/KPI";
import { Pill, PillRow } from "../components/ui/Pill";
import { ResultDot } from "../components/ui/ResultDot";
import { EmptyState } from "../components/ui/EmptyState";
import { LibraryFilters, LibraryGame } from "./library/filter";

const RESULTS: Array<LibraryFilters["result"]> = ["all", "win", "loss"];
const PAGE_SIZE = 100;

export function Library({ refreshKey: _ }: { refreshKey: number }) {
  const navigate = useNavigate();

  const [params, setParams] = useSearchParams();
  const search = params.get("search") ?? "";
  const char = params.get("char") ?? "all";
  const stage = params.get("stage") ?? "all";
  const result = params.get("result") ?? "all";
  const playerCharacter = params.get("player") ?? "all";
  const selectedId = params.get("highlight");
  const selected = HIGHLIGHT_FILTERS.find((option) => option.id === selectedId);
  const highlight = selected?.id ?? "all";
  const page = Math.max(0, Number.parseInt(params.get("page") ?? "0", 10) || 0);
  const deferredSearch = useDeferredValue(search);

  function changeFilter(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value && value !== "all") next.set(key, value);
    else next.delete(key);
    if (key !== "page") next.delete("page");
    if (key === "player" && value !== "all" && selected?.character && selected.character !== value) {
      next.delete("highlight");
    }
    setParams(next, { replace: true });
  }

  const filters = useMemo(
    () => ({
      search: deferredSearch,
      highlight,
      playerCharacter,
      char,
      stage,
      result,
      limit: PAGE_SIZE,
      offset: page * PAGE_SIZE,
    }),
    [deferredSearch, highlight, playerCharacter, char, stage, result, page],
  );

  const { data, isLoading, isError, refetch, isFetching } = useLibraryGames(filters);
  const games = (data?.games ?? []) as LibraryGame[];
  const total = data?.total ?? 0;
  const totalUnfiltered = data?.totalUnfiltered ?? total;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const pageStart = total === 0 ? 0 : page * PAGE_SIZE + 1;
  const pageEnd = page * PAGE_SIZE + games.length;
  const showingSearchMatches = deferredSearch.trim() !== "" || !!selected;
  const columnCount = showingSearchMatches ? 10 : 9;

  useEffect(() => {
    if (!isFetching && data && page >= pageCount) {
      const next = new URLSearchParams(params);
      next.set("page", String(pageCount - 1));
      setParams(next, { replace: true });
    }
  }, [isFetching, data, page, pageCount, params, setParams]);

  const filtersActive =
    !!selected ||
    playerCharacter !== "all" ||
    search.trim() !== "" ||
    char !== "all" ||
    stage !== "all" ||
    result !== "all";
  const clearFilters = () => setParams({}, { replace: true });

  return (
    <div>
      <div className="page-header">
        <div>
          <h1>Library</h1>
          <p>
            <span className="mono" style={{ color: "var(--accent)", fontWeight: 700 }}>
              {total}
            </span>{" "}
            {filtersActive ? `of ${totalUnfiltered} games` : "games"}
            {filtersActive && (
              <>
                {" · "}
                <button type="button" className="btn" onClick={clearFilters}>
                  Clear filters
                </button>
              </>
            )}
          </p>
        </div>
      </div>

      {isError && (
        <div className="sessions-error" role="alert">
          Failed to load games.{" "}
          <button type="button" className="btn" onClick={() => refetch()}>
            Retry
          </button>
        </div>
      )}

      {(() => {
        const filteredWins = data?.wins ?? 0;
        const filteredLosses = data?.losses ?? 0;
        const decisive = filteredWins + filteredLosses;
        const filteredWR = decisive > 0 ? (filteredWins / decisive) * 100 : 0;
        return (
          <div className="kpi-grid" style={{ marginBottom: 12 }}>
            {/* Until the first result arrives there is no figure to show; a "0" here would be a number nobody measured. */}
            <KPI
              label="Filtered"
              value={total}
              sub={isFetching ? "updating" : `${pageStart}-${pageEnd || 0} shown`}
              loading={data === undefined}
            />
            <KPI
              label="Win Rate"
              value={`${filteredWR.toFixed(0)}%`}
              sub={`${filteredWins}W · ${filteredLosses}L`}
              loading={data === undefined}
            />
            <KPI label="Unique Opponents" value={data?.uniqueOpponents ?? 0} loading={data === undefined} />
            <KPI label="Characters Played" value={data?.charactersPlayed ?? 0} loading={data === undefined} />
          </div>
        );
      })()}

      <Card>
        <div className="library-filter-grid">
          <div>
            <div className="tweaks-label">Search games & moments</div>
            <input
              value={search}
              onChange={(e) => changeFilter("search", e.target.value)}
              placeholder="Zero-to-death, Ken combo, ZAIN…"
              className="library-filter-input"
              aria-label="Search games by opponent, character, stage, move, or detected moment"
            />
          </div>
          <div>
            <div className="tweaks-label">Your character</div>
            <select
              className="library-filter-input"
              aria-label="Your character"
              value={playerCharacter}
              onChange={(e) => changeFilter("player", e.target.value)}
            >
              <option value="all">All characters</option>
              {FILTER_CHARACTERS.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <div className="tweaks-label">Highlight or technique</div>
            <select
              className="library-filter-input"
              aria-label="Highlight or technique"
              value={highlight}
              onChange={(e) => changeFilter("highlight", e.target.value)}
            >
              <option value="all">All highlights &amp; techniques</option>
              {HIGHLIGHT_GROUPS.map((group) => {
                const options = HIGHLIGHT_FILTERS.filter(
                  (item) =>
                    item.group === group &&
                    (!item.character || playerCharacter === "all" || item.character === playerCharacter),
                );
                if (!options.length) return null;
                return (
                  <optgroup key={group} label={group}>
                    {options.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.character && playerCharacter === "all" && !item.label.startsWith(item.character)
                          ? item.character + " · "
                          : ""}
                        {item.label}
                      </option>
                    ))}
                  </optgroup>
                );
              })}
            </select>
          </div>
          <div>
            <div className="tweaks-label">Opponent character</div>
            <select
              value={char}
              onChange={(e) => changeFilter("char", e.target.value)}
              className="library-filter-input"
            >
              <option value="all">All characters</option>
              {(data?.characters ?? []).map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <div className="tweaks-label">Stage</div>
            <select
              value={stage}
              onChange={(e) => changeFilter("stage", e.target.value)}
              className="library-filter-input"
            >
              <option value="all">All stages</option>
              {(data?.stages ?? []).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <div>
            <div className="tweaks-label">Result</div>
            <PillRow>
              {RESULTS.map((r) => (
                <Pill key={r} active={result === r} onClick={() => changeFilter("result", r)}>
                  {r}
                </Pill>
              ))}
            </PillRow>
          </div>
        </div>
      </Card>

      <Card style={{ padding: 0, overflow: "hidden" }}>
        <div className="library-table-toolbar">
          <span>
            Showing <strong>{pageStart}</strong>-<strong>{pageEnd}</strong> of <strong>{total}</strong>
          </span>
          <div className="library-page-controls">
            <button
              className="btn btn-ghost"
              disabled={page === 0 || isFetching}
              onClick={() => changeFilter("page", String(page - 1))}
            >
              Previous
            </button>
            <span className="mono">
              {page + 1} / {pageCount}
            </span>
            <button
              className="btn btn-ghost"
              disabled={page + 1 >= pageCount || isFetching}
              onClick={() => changeFilter("page", String(page + 1))}
            >
              Next
            </button>
          </div>
        </div>
        <DataTable
          colWidths={
            showingSearchMatches
              ? ["32px", undefined, undefined, undefined, "220px", "104px", "104px", "104px", "104px", undefined]
              : ["32px", undefined, undefined, undefined, "104px", "104px", "104px", "104px", undefined]
          }
        >
          <thead>
            <tr>
              <th>Res</th>
              <th>Matchup</th>
              <th>Opponent</th>
              <th>Stage</th>
              {showingSearchMatches && <th>Matching moments</th>}
              <th>Stocks</th>
              <th>Neutral</th>
              <th>L-Cancel</th>
              <th>Dmg/Op</th>
              <th>Date</th>
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              <tr>
                <td colSpan={columnCount}>
                  <div style={{ display: "flex", justifyContent: "center", padding: 32 }}>
                    <div className="spinner" />
                  </div>
                </td>
              </tr>
            ) : total === 0 && !filtersActive ? (
              <tr>
                <td colSpan={columnCount}>
                  <EmptyState
                    title="No replays imported yet"
                    sub="Import a replay folder to start building your library."
                    cta={{ label: "Open Settings", onClick: () => navigate("/settings") }}
                  />
                </td>
              </tr>
            ) : games.length === 0 ? (
              <tr>
                <td colSpan={columnCount}>No games match that opponent, matchup, or detected moment.</td>
              </tr>
            ) : (
              games.map((g) => {
                const matches = g.searchMatches ?? [];
                const game = g as unknown as {
                  playerCharacter?: string;
                  playerFinalStocks?: number;
                  opponentFinalStocks?: number;
                  neutralWinRate?: number;
                  lCancelRate?: number;
                  avgDamagePerOpening?: number;
                  playedAt?: string;
                };
                return (
                  <tr
                    key={g.id}
                    onClick={() => navigate(`/game/${g.id}`)}
                    onKeyDown={(e) => {
                      if ((e.target as HTMLElement).closest("button")) return;
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        navigate(`/game/${g.id}`);
                      }
                    }}
                    tabIndex={0}
                    role="button"
                    aria-label={`Open ${g.result} vs ${g.opponentTag} on ${g.stage}`}
                    style={{ cursor: "pointer" }}
                  >
                    <td>
                      <ResultDot result={g.result} aria-hidden />
                    </td>
                    <td style={{ fontWeight: 600 }}>
                      {game.playerCharacter || "—"} <span style={{ color: "var(--text-muted)" }}>vs</span>{" "}
                      {g.opponentCharacter}
                    </td>
                    <td style={{ color: "var(--text-secondary)" }}>{g.opponentTag}</td>
                    <td style={{ color: "var(--text-secondary)" }}>{g.stage}</td>
                    {showingSearchMatches && (
                      <td>
                        {matches.length > 0 ? (
                          <div className="library-search-matches">
                            {matches.map((match) => (
                              <button
                                key={match.id}
                                type="button"
                                className={`library-search-match${match.didKill ? " library-search-match-kill" : ""}`}
                                title={`${match.label} — ${match.description}`}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  navigate(`/game/${g.id}`, {
                                    state: GAME_RESULT_TYPES.has(match.type) ? null : { seekFrame: match.startFrame },
                                  });
                                }}
                                onKeyDown={(event) => event.stopPropagation()}
                              >
                                <span>{match.label}</span>
                                {!GAME_RESULT_TYPES.has(match.type) && <span className="mono">{match.timestamp}</span>}
                              </button>
                            ))}
                          </div>
                        ) : (
                          <span className="library-search-game-match">
                            {g.searchTechniqueMatch
                              ? selected
                                ? "Game stat · " + selected.label
                                : "Technique detected"
                              : "Game details"}
                          </span>
                        )}
                      </td>
                    )}
                    <td className="mono">
                      {game.playerFinalStocks ?? "—"}-{game.opponentFinalStocks ?? "—"}
                    </td>
                    <td className="mono">
                      {typeof game.neutralWinRate === "number" ? `${(game.neutralWinRate * 100).toFixed(1)}%` : "—"}
                    </td>
                    <td className="mono">
                      {typeof game.lCancelRate === "number" ? `${(game.lCancelRate * 100).toFixed(0)}%` : "—"}
                    </td>
                    <td className="mono">
                      {typeof game.avgDamagePerOpening === "number" ? game.avgDamagePerOpening.toFixed(1) : "—"}
                    </td>
                    <td className="mono" style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                      {game.playedAt
                        ? new Date(game.playedAt).toLocaleDateString(undefined, {
                            month: "short",
                            day: "numeric",
                          })
                        : ""}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </DataTable>
      </Card>
    </div>
  );
}
