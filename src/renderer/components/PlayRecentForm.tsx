import { useEffect } from "react";
import { playRecentFormView } from "../../playRecentForm";
import { usePerformanceHub } from "../hooks/queries";

export function PlayRecentForm() {
  const { data, isPending, error, refetch } = usePerformanceHub();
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
        Could not load recent form.
      </p>
    );
  if (isPending) return <p className="helper-text">Loading recent games…</p>;
  const view = playRecentFormView(data);
  if (!view) return <p className="helper-text">Import games to build your recent-form baseline.</p>;
  return (
    <>
      <p className="helper-text">{view.caption}</p>
      {view.rows.map((row) => (
        <div className="play-form-metric" key={row.key}>
          <div>
            <span>{row.label}</span>
            <strong>{row.value}</strong>
          </div>
          <small>{row.previous == null ? "Baseline pending" : `Previously ${row.previous}`}</small>
        </div>
      ))}
    </>
  );
}
