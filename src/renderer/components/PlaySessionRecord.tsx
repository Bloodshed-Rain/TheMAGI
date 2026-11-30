import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { playRecordStreakText, type PlayRecord } from "../../playRecord";

const QUERY_KEY = ["playRecord"];

/** "6:00 AM", or "yesterday 6:00 AM" when the window opened before midnight. */
function sinceLabel(since: Date, now: Date): string {
  const time = since.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return since.toDateString() === now.toDateString() ? time : `yesterday ${time}`;
}

/** Play Mode module: wins and losses for this sitting, sized to be read on a
 *  stream. The numbers are the stored results of imported games. */
export function PlaySessionRecord() {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  // The window can open (6 AM) with no import to announce it, so poll as well.
  const { data, isPending, error, refetch } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => window.clippi.playRecord(),
    refetchInterval: 60_000,
    staleTime: 0,
  });
  useEffect(
    () =>
      window.clippi.onImported(() => {
        void refetch();
      }),
    [refetch],
  );

  if (error)
    return (
      <p role="alert" className="error-text">
        Could not load the session record.
      </p>
    );
  if (isPending || !data) return <p className="helper-text">Loading…</p>;
  if (!data.identified)
    return (
      <p className="helper-text">
        Set your connect code or tag in <a href="#/settings">Settings → Profile</a> so MAGI can tell which results are
        yours.
      </p>
    );

  const reset = async () => {
    setResetError(null);
    try {
      queryClient.setQueryData<PlayRecord>(QUERY_KEY, await window.clippi.playRecordReset());
      setConfirming(false);
    } catch (e) {
      setResetError(e instanceof Error ? e.message : String(e));
    }
  };
  const { wins, losses, undecided, streak } = data;
  const streakText = playRecordStreakText(streak);
  const spoken = `${wins} ${wins === 1 ? "win" : "wins"}, ${losses} ${losses === 1 ? "loss" : "losses"}`;

  return (
    <div className="play-record">
      <div className="play-record-score" role="img" aria-label={spoken}>
        <div className="play-record-side is-win">
          <strong>{wins}</strong>
          <small>{wins === 1 ? "Win" : "Wins"}</small>
        </div>
        <span aria-hidden="true">–</span>
        <div className="play-record-side is-loss">
          <strong>{losses}</strong>
          <small>{losses === 1 ? "Loss" : "Losses"}</small>
        </div>
      </div>
      {streak && streakText && <p className={`play-record-streak is-${streak.type}`}>{streakText}</p>}
      <p className="helper-text" role="status">
        Games started since {sinceLabel(new Date(data.since), new Date())}
        {data.fromReset ? " (your reset)" : ""}
        {undecided > 0 && ` · ${undecided} with no result not counted`}
      </p>
      {confirming ? (
        <div className="play-record-confirm">
          <span>Start a new count from now?</span>
          <button className="btn btn-danger btn-icon-small" onClick={() => void reset()}>
            Reset
          </button>
          <button className="btn btn-ghost btn-icon-small" onClick={() => setConfirming(false)}>
            Keep
          </button>
        </div>
      ) : (
        <button className="btn btn-ghost btn-icon-small" onClick={() => setConfirming(true)}>
          Reset count
        </button>
      )}
      {resetError && (
        <p role="alert" className="error-text">
          Could not reset: {resetError}
        </p>
      )}
    </div>
  );
}
