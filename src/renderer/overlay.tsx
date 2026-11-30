import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { parseObsAlertLevel, parseObsOverlayModule, parseObsStatIds } from "../obsOverlay";
import { ObsOverlay } from "./overlay/ObsOverlay";
import "./styles/obs-overlay.css";

// Entry point of the page OBS browser sources load from MAGI's local overlay
// server. It has no preload bridge: everything it shows arrives over that
// server's event stream.
const params = new URLSearchParams(window.location.search);
// The server serves the page at /<module>. In development Vite serves it and the module is a parameter.
const module = parseObsOverlayModule(params.get("module") ?? window.location.pathname.replace(/^\/+/, ""));
// Development only: the overlay server is on another origin than Vite.
const devApi = import.meta.env.DEV ? (params.get("api") ?? "") : "";
const api = /^http:\/\/(127\.0\.0\.1|localhost):\d{1,5}$/.test(devApi) ? devApi : "";
const align = params.get("align");

const root = createRoot(document.getElementById("root")!);
if (module)
  root.render(
    <StrictMode>
      <ObsOverlay
        module={module}
        api={api}
        panel={params.get("panel") === "1"}
        align={align === "left" || align === "right" ? align : "center"}
        bottom={params.get("valign") === "bottom"}
        statIds={parseObsStatIds(params.get("stats"))}
        alertLevel={parseObsAlertLevel(params.get("level"))}
      />
    </StrictMode>,
  );
else root.render(<p className="obs-missing">Unknown MAGI overlay. Copy the address again from Settings → OBS.</p>);
