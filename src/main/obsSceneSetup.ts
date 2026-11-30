import {
  OBS_SCENE_NAME,
  OBS_SCENE_SOURCES,
  dolphinWindowRank,
  obsBrowserSourceSettings,
  pickDolphinWindow,
  planObsScene,
  type ObsSceneBox,
  type ObsSceneSetupResult,
} from "../obsScene";
import { ObsRequestError } from "./obsRemoteClient";

type ObsRequest = (requestType: string, requestData?: Record<string, unknown>) => Promise<Record<string, unknown>>;

// obs-websocket RequestStatus (protocol reference).
const STATUS_RESOURCE_NOT_FOUND = 600;
// OBS source ids (obs-browser and win-capture plugins).
const KIND_BROWSER = "browser_source";
const KIND_WINDOW = "window_capture";
/** window_capture `priority`: match the window by its executable, since Dolphin's title changes every second. */
const WINDOW_PRIORITY_EXE = 2;
/** browser_source's "Refresh cache of current page" button. OBS never retries a page that failed to load. */
const BROWSER_REFRESH_BUTTON = "refreshnocache";
/** OBS_ALIGN_LEFT | OBS_ALIGN_TOP: `positionX/Y` is the item's top-left corner. */
const ALIGN_TOP_LEFT = 5;
const ALIGN_CENTER = 0;

const names = (list: unknown, key: string): string[] =>
  Array.isArray(list)
    ? list.map((item) => (item as Record<string, unknown>)[key]).filter((v): v is string => typeof v === "string")
    : [];

/**
 * Build (or refresh) the MAGI scene in the connected OBS.
 *
 * It only ever adds: a scene named "MAGI" and sources named "MAGI …". No other
 * scene or source is changed, and OBS stays on whatever scene it is showing, so
 * running it while live changes nothing on stream. Running it again updates the
 * same sources in place of adding copies and reloads their pages. The game
 * source keeps the window it has unless that is Dolphin's menu (or nothing)
 * and the game window is now open.
 */
export async function setUpObsScene(request: ObsRequest, overlayPort: number): Promise<ObsSceneSetupResult> {
  const video = await request("GetVideoSettings");
  const plan = planObsScene({ width: Number(video.baseWidth), height: Number(video.baseHeight) });
  const result: ObsSceneSetupResult = {
    sceneName: OBS_SCENE_NAME,
    canvas: plan.canvas,
    created: [],
    updated: [],
    notes: [],
  };

  const kindList = (await request("GetInputKindList", { unversioned: true })).inputKinds;
  const kinds: unknown[] = Array.isArray(kindList) ? kindList : [];
  const hasKind = (kind: string) => kinds.includes(kind);
  if (!hasKind(KIND_BROWSER)) throw new Error("This OBS has no Browser Source, which the MAGI overlays need.");

  if (!names((await request("GetSceneList")).scenes, "sceneName").includes(OBS_SCENE_NAME))
    await request("CreateScene", { sceneName: OBS_SCENE_NAME });
  const existing = new Set(names((await request("GetInputList")).inputs, "inputName"));

  /** Put a source in the scene (making it if needed) and return its scene item id. */
  const place = async (
    inputName: string,
    inputKind: string,
    inputSettings: Record<string, unknown>,
    updateSettings: boolean,
  ): Promise<{ sceneItemId: number; created: boolean }> => {
    if (!existing.has(inputName)) {
      const made = await request("CreateInput", { sceneName: OBS_SCENE_NAME, inputName, inputKind, inputSettings });
      result.created.push(inputName);
      return { sceneItemId: Number(made.sceneItemId), created: true };
    }
    if (updateSettings) await request("SetInputSettings", { inputName, inputSettings, overlay: true });
    result.updated.push(inputName);
    try {
      const found = await request("GetSceneItemId", { sceneName: OBS_SCENE_NAME, sourceName: inputName });
      return { sceneItemId: Number(found.sceneItemId), created: false };
    } catch (error) {
      // The source exists but was removed from the scene: put it back.
      if (!(error instanceof ObsRequestError) || error.code !== STATUS_RESOURCE_NOT_FOUND) throw error;
      const added = await request("CreateSceneItem", { sceneName: OBS_SCENE_NAME, sourceName: inputName });
      return { sceneItemId: Number(added.sceneItemId), created: false };
    }
  };
  const transform = (sceneItemId: number, sceneItemTransform: Record<string, unknown>) =>
    request("SetSceneItemTransform", { sceneName: OBS_SCENE_NAME, sceneItemId, sceneItemTransform });
  /** A browser source is drawn at its own size, so it only needs a position. */
  const placeOverlay = async (inputName: string, module: "left" | "right" | "alerts", box: ObsSceneBox) => {
    const { sceneItemId, created } = await place(
      inputName,
      KIND_BROWSER,
      obsBrowserSourceSettings(overlayPort, module, box),
      true,
    );
    // A page that failed to load (MAGI was closed, overlays were off) stays blank until reloaded.
    if (!created) await refreshBrowserSource(request, inputName);
    await transform(sceneItemId, {
      positionX: box.x,
      positionY: box.y,
      alignment: ALIGN_TOP_LEFT,
      boundsType: "OBS_BOUNDS_NONE",
      scaleX: 1,
      scaleY: 1,
      rotation: 0,
    });
  };

  // The game first, so everything after it is drawn on top.
  if (hasKind(KIND_WINDOW)) {
    const game = await place(
      OBS_SCENE_SOURCES.game,
      KIND_WINDOW,
      { priority: WINDOW_PRIORITY_EXE, cursor: false, client_area: true },
      false,
    );
    // Whatever shape Dolphin's window is, it is fitted inside the 4:3 box and centered.
    await transform(game.sceneItemId, {
      positionX: plan.game.x,
      positionY: plan.game.y,
      alignment: ALIGN_TOP_LEFT,
      boundsType: "OBS_BOUNDS_SCALE_INNER",
      boundsAlignment: ALIGN_CENTER,
      boundsWidth: plan.game.width,
      boundsHeight: plan.game.height,
      rotation: 0,
    });
    const current = game.created
      ? undefined
      : (await request("GetInputSettings", { inputName: OBS_SCENE_SOURCES.game })).inputSettings;
    const currentWindow = (current as { window?: unknown } | undefined)?.window;
    const listed = await request("GetInputPropertiesListPropertyItems", {
      inputName: OBS_SCENE_SOURCES.game,
      propertyName: "window",
    });
    const window = pickDolphinWindow(Array.isArray(listed.propertyItems) ? listed.propertyItems : []);
    // Only ever a step up from nothing or from Dolphin's menu to the game. Any other window the player chose stays.
    const replaceable = typeof currentWindow !== "string" || currentWindow === "" || isDolphinMenu(currentWindow);
    if (window && replaceable && dolphinWindowRank(window) > dolphinWindowRank(currentWindow)) {
      await request("SetInputSettings", {
        inputName: OBS_SCENE_SOURCES.game,
        inputSettings: { window },
        overlay: true,
      });
      result.notes.push(
        `"${OBS_SCENE_SOURCES.game}" is capturing Dolphin; if it shows the wrong window, pick another in its properties.`,
      );
    } else if (!window && typeof currentWindow !== "string") {
      result.notes.push(
        `Dolphin is not open, so "${OBS_SCENE_SOURCES.game}" is empty: start the game and press the button again, or choose the window in the source's properties.`,
      );
    }
  } else {
    result.notes.push("This OBS has no Window Capture, so add your own capture of the game to the scene.");
  }

  if (plan.left && plan.right) {
    await placeOverlay(OBS_SCENE_SOURCES.left, "left", plan.left);
    await placeOverlay(OBS_SCENE_SOURCES.right, "right", plan.right);
  } else {
    result.notes.push("This canvas leaves no room beside a 4:3 game, so no sidebars were added.");
  }
  await placeOverlay(OBS_SCENE_SOURCES.alerts, "alerts", plan.alerts);
  return result;
}

/** Dolphin's menu window: the lowest-ranked Dolphin window, never the one showing the game. */
function isDolphinMenu(window: string): boolean {
  return dolphinWindowRank(window) === 1;
}

/** Reload one browser source. Best effort: a source without the button is left as it is. */
async function refreshBrowserSource(request: ObsRequest, inputName: string): Promise<boolean> {
  try {
    await request("PressInputPropertiesButton", { inputName, propertyName: BROWSER_REFRESH_BUTTON });
    return true;
  } catch (error) {
    if (!(error instanceof ObsRequestError)) throw error;
    return false;
  }
}

/**
 * Reload every browser source in OBS that points at MAGI's overlay server, and
 * return their names. OBS loads a browser source once: one that was opened
 * while MAGI was closed shows nothing until it is reloaded, so MAGI does this
 * when the overlay server and the OBS connection are both up. Sources pointing
 * anywhere else are not touched.
 */
export async function refreshObsOverlaySources(request: ObsRequest, overlayPort: number): Promise<string[]> {
  const origins = [`http://127.0.0.1:${overlayPort}/`, `http://localhost:${overlayPort}/`];
  const refreshed: string[] = [];
  for (const inputName of names((await request("GetInputList", { inputKind: KIND_BROWSER })).inputs, "inputName")) {
    const settings = (await request("GetInputSettings", { inputName })).inputSettings as { url?: unknown } | undefined;
    const url = settings?.url;
    if (typeof url !== "string" || !origins.some((origin) => url.startsWith(origin))) continue;
    if (await refreshBrowserSource(request, inputName)) refreshed.push(inputName);
  }
  return refreshed;
}
