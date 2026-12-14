import { Suspense } from "react";
import { Oracle } from "../pageRegistry";
import { useOracleStore } from "../stores/useOracleStore";
import { OracleIcon } from "./NavIcons";

export function OracleButton({ toolbar = false }: { toolbar?: boolean }) {
  const open = useOracleStore((s) => s.open);
  const busy = useOracleStore((s) => s.phase === "asking");
  const unread = useOracleStore((s) => s.unread);
  const setOpen = useOracleStore((s) => s.setOpen);
  const label = open ? "Minimize Oracle" : busy ? "Oracle is thinking" : unread ? "Oracle has an update" : "Ask Oracle";
  const shortcut = navigator.platform.includes("Mac") ? "⌘ 9" : "Ctrl 9";
  return (
    <button
      id="oracle-launcher"
      type="button"
      className={toolbar ? "oracle-launcher oracle-toolbar" : "oracle-launcher oracle-floating"}
      onClick={() => setOpen(!open)}
      aria-expanded={open}
      aria-controls={open ? "oracle-dock" : undefined}
      aria-label={label}
      aria-keyshortcuts="Control+9 Meta+9"
      data-busy={busy}
      data-unread={unread}
      title={toolbar ? label + " · " + shortcut : undefined}
    >
      <OracleIcon size={toolbar ? 26 : 36} />
      {!toolbar && (
        <span className="oracle-hint" aria-hidden="true">
          {label}
          <kbd>{shortcut}</kbd>
        </span>
      )}
    </button>
  );
}

export function OracleDock({ play = false }: { play?: boolean }) {
  const setOpen = useOracleStore((s) => s.setOpen);

  function minimize() {
    setOpen(false);
    requestAnimationFrame(() => document.getElementById("oracle-launcher")?.focus({ preventScroll: true }));
  }

  return (
    <aside
      id="oracle-dock"
      role="dialog"
      aria-label="MAGI Oracle"
      className={play ? "oracle-dock oracle-play-dock" : "oracle-dock oracle-floating"}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.stopPropagation();
          event.preventDefault();
          minimize();
        }
      }}
    >
      <Suspense
        fallback={
          <div className="page-loading">
            <div className="spinner" />
          </div>
        }
      >
        <Oracle onMinimize={minimize} />
      </Suspense>
    </aside>
  );
}
