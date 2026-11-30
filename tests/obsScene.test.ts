import { describe, expect, it } from "vitest";
import { ObsRequestError } from "../src/main/obsRemoteClient";
import { refreshObsOverlaySources, setUpObsScene } from "../src/main/obsSceneSetup";
import {
  MIN_OBS_SIDEBAR_BAR,
  OBS_SCENE_NAME,
  OBS_SCENE_SOURCES,
  obsBrowserSourceSettings,
  obsSceneSetupText,
  dolphinWindowRank,
  pickDolphinWindow,
  planObsScene,
} from "../src/obsScene";

describe("MAGI scene layout", () => {
  it("centers a 4:3 game on a 1080p canvas with a 240-pixel bar on each side", () => {
    expect(planObsScene({ width: 1920, height: 1080 })).toEqual({
      canvas: { width: 1920, height: 1080 },
      game: { x: 240, y: 0, width: 1440, height: 1080 },
      left: { x: 0, y: 0, width: 240, height: 1080 },
      right: { x: 1680, y: 0, width: 240, height: 1080 },
      alerts: { x: 264, y: 24, width: 460, height: 330 },
    });
  });

  it("scales with the canvas", () => {
    const qhd = planObsScene({ width: 2560, height: 1440 });
    expect(qhd.game).toEqual({ x: 320, y: 0, width: 1920, height: 1440 });
    expect(qhd.left).toEqual({ x: 0, y: 0, width: 320, height: 1440 });
    expect(qhd.right).toEqual({ x: 2240, y: 0, width: 320, height: 1440 });
    expect(qhd.alerts).toEqual({ x: 352, y: 32, width: 613, height: 440 });
    const hd = planObsScene({ width: 1280, height: 720 });
    expect(hd.game).toEqual({ x: 160, y: 0, width: 960, height: 720 });
    expect(hd.left!.width).toBe(160);
  });

  it("keeps every source inside the canvas and the sidebars off the game", () => {
    for (const canvas of [
      { width: 1920, height: 1080 },
      { width: 2560, height: 1440 },
      { width: 1280, height: 720 },
      { width: 1920, height: 1200 },
      { width: 3440, height: 1440 },
      { width: 1366, height: 768 },
    ]) {
      const plan = planObsScene(canvas);
      for (const box of [plan.game, plan.left, plan.right, plan.alerts]) {
        if (!box) continue;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(canvas.width);
        expect(box.y + box.height).toBeLessThanOrEqual(canvas.height);
      }
      // 4:3 within a pixel of rounding.
      expect(Math.abs(plan.game.width / plan.game.height - 4 / 3)).toBeLessThan(0.002);
      if (plan.left && plan.right) {
        expect(plan.left.x + plan.left.width).toBeLessThanOrEqual(plan.game.x);
        expect(plan.right.x).toBeGreaterThanOrEqual(plan.game.x + plan.game.width);
        expect(plan.left.width).toBe(plan.right.width);
      }
    }
  });

  it("adds no sidebars when the canvas has no room beside the game", () => {
    const square = planObsScene({ width: 1440, height: 1080 });
    expect(square.game).toEqual({ x: 0, y: 0, width: 1440, height: 1080 });
    expect(square.left).toBeNull();
    expect(square.right).toBeNull();
    // A bar just under the minimum is still too narrow; at the minimum it is used.
    const narrow = planObsScene({ width: 1440 + 2 * (MIN_OBS_SIDEBAR_BAR - 1), height: 1080 });
    expect(narrow.left).toBeNull();
    expect(planObsScene({ width: 1440 + 2 * MIN_OBS_SIDEBAR_BAR, height: 1080 }).left).not.toBeNull();
    // A canvas taller than 4:3 letterboxes the game instead of overflowing.
    expect(planObsScene({ width: 1080, height: 1920 }).game).toEqual({ x: 0, y: 555, width: 1080, height: 810 });
  });

  it("points each browser source at its overlay, at the size of its box", () => {
    expect(obsBrowserSourceSettings(47826, "left", { x: 0, y: 0, width: 240, height: 1080 })).toEqual({
      url: "http://127.0.0.1:47826/left",
      width: 240,
      height: 1080,
    });
  });
});

describe("picking Dolphin's window", () => {
  const item = (itemValue: string) => ({ itemName: itemValue, itemValue, itemEnabled: true });
  const main = "Faster Melee - Slippi (3.5.2) - Netplay:wxWindowNR:Slippi Dolphin.exe";
  const render =
    "Faster Melee - Slippi (3.5.2) - Netplay | JIT64 DC | Direct3D 11 | HLE | FPS#3A 60 - VPS#3A 60 - 100%:wxWindowNR:Slippi Dolphin.exe";

  it("picks the game, not the menu, of the two windows Slippi's Dolphin keeps open", () => {
    // Observed with Slippi Dolphin 3.7.0 during a game: the menu is listed first.
    const menu = "Dolphin:wxWindowNR:Slippi Dolphin.exe";
    const game = "Faster Melee - Slippi (3.7.0):wxWindowNR:Slippi Dolphin.exe";
    expect(pickDolphinWindow([item(menu), item(game)])).toBe(game);
    expect(pickDolphinWindow([item(game), item(menu)])).toBe(game);
    // The menu alone is still better than nothing.
    expect(pickDolphinWindow([item(menu)])).toBe(menu);
    expect(dolphinWindowRank(menu)).toBeLessThan(dolphinWindowRank(game));
    expect(dolphinWindowRank(game)).toBeLessThan(dolphinWindowRank(render));
    expect(dolphinWindowRank("Dolphin 2412:Qt672QWindowIcon:Dolphin.exe")).toBeGreaterThan(dolphinWindowRank(menu));
    expect(dolphinWindowRank("Dolphin:Notepad:notepad.exe")).toBe(0);
    expect(dolphinWindowRank(undefined)).toBe(0);
  });

  it("matches by executable and prefers the window carrying Dolphin's status line", () => {
    expect(pickDolphinWindow([item("Settings:ApplicationFrameWindow:SystemSettings.exe"), item(main)])).toBe(main);
    expect(pickDolphinWindow([item(main), item(render)])).toBe(render);
    expect(pickDolphinWindow([item("Dolphin 2412:Qt672QWindowIcon:Dolphin.exe")])).toBe(
      "Dolphin 2412:Qt672QWindowIcon:Dolphin.exe",
    );
  });

  it("is not fooled by a window that only mentions Dolphin in its title", () => {
    expect(pickDolphinWindow([item("Slippi Dolphin.exe - Notepad:Notepad:notepad.exe")])).toBeNull();
    expect(
      pickDolphinWindow([item("how to set up dolphin.exe - Google Chrome:Chrome_WidgetWin_1:chrome.exe")]),
    ).toBeNull();
  });

  it("returns nothing when Dolphin is not open or the list is unusable", () => {
    expect(pickDolphinWindow([])).toBeNull();
    expect(pickDolphinWindow([{ itemValue: 5 }, {}, { itemValue: "" }])).toBeNull();
  });
});

// ── A stand-in OBS that keeps scenes, inputs and scene items ──────────

interface FakeInput {
  kind: string;
  settings: Record<string, unknown>;
}
function fakeObs(options: { kinds?: string[]; windows?: string[]; canvas?: [number, number] } = {}) {
  /** Browser sources whose page was reloaded, in order. */
  const refreshed: string[] = [];
  const kinds = options.kinds ?? ["browser_source", "window_capture", "monitor_capture"];
  const scenes = new Map<string, { id: number; source: string; transform: Record<string, unknown> }[]>([["Scene", []]]);
  const inputs = new Map<string, FakeInput>();
  const calls: { type: string; data?: Record<string, unknown> }[] = [];
  let nextItemId = 1;
  let programScene = "Scene";
  const addItem = (sceneName: string, source: string) => {
    const scene = scenes.get(sceneName);
    if (!scene) throw new ObsRequestError("CreateSceneItem", 600, "No scene was found");
    const item = { id: nextItemId++, source, transform: {} };
    scene.push(item);
    return item.id;
  };
  const request = async (type: string, data: Record<string, any> = {}): Promise<Record<string, unknown>> => {
    calls.push({ type, ...(Object.keys(data).length ? { data } : {}) });
    switch (type) {
      case "GetVideoSettings":
        return { baseWidth: options.canvas?.[0] ?? 1920, baseHeight: options.canvas?.[1] ?? 1080 };
      case "GetInputKindList":
        return { inputKinds: kinds };
      case "GetSceneList":
        return {
          currentProgramSceneName: programScene,
          scenes: [...scenes.keys()].map((sceneName, sceneIndex) => ({ sceneName, sceneIndex })),
        };
      case "CreateScene":
        if (scenes.has(data.sceneName)) throw new ObsRequestError(type, 601, "A source already exists by that name");
        scenes.set(data.sceneName, []);
        return {};
      case "GetInputList":
        return {
          inputs: [...inputs]
            .filter(([, input]) => !data.inputKind || input.kind === data.inputKind)
            .map(([inputName, input]) => ({ inputName, inputKind: input.kind })),
        };
      case "GetInputSettings": {
        const input = inputs.get(data.inputName);
        if (!input) throw new ObsRequestError(type, 600, "No source was found");
        return { inputSettings: { ...input.settings }, inputKind: input.kind };
      }
      case "PressInputPropertiesButton": {
        const input = inputs.get(data.inputName);
        if (!input) throw new ObsRequestError(type, 600, "No source was found");
        if (input.kind !== "browser_source" || data.propertyName !== "refreshnocache")
          throw new ObsRequestError(type, 600, "Unable to find a property by that name");
        refreshed.push(data.inputName);
        return {};
      }
      case "CreateInput":
        if (inputs.has(data.inputName)) throw new ObsRequestError(type, 601, "A source already exists by that name");
        inputs.set(data.inputName, { kind: data.inputKind, settings: { ...data.inputSettings } });
        return { sceneItemId: addItem(data.sceneName, data.inputName) };
      case "SetInputSettings": {
        const input = inputs.get(data.inputName);
        if (!input) throw new ObsRequestError(type, 600, "No source was found");
        input.settings = { ...input.settings, ...data.inputSettings };
        return {};
      }
      case "GetSceneItemId": {
        const item = scenes.get(data.sceneName)?.find((entry) => entry.source === data.sourceName);
        if (!item)
          throw new ObsRequestError(type, 600, "No scene items were found in the specified scene by that name");
        return { sceneItemId: item.id };
      }
      case "CreateSceneItem":
        return { sceneItemId: addItem(data.sceneName, data.sourceName) };
      case "SetSceneItemTransform": {
        const item = scenes.get(data.sceneName)?.find((entry) => entry.id === data.sceneItemId);
        if (!item) throw new ObsRequestError(type, 600, "No scene items were found");
        item.transform = { ...item.transform, ...data.sceneItemTransform };
        return {};
      }
      case "GetInputPropertiesListPropertyItems":
        return {
          propertyItems: (options.windows ?? []).map((itemValue) => ({
            itemName: itemValue,
            itemValue,
            itemEnabled: true,
          })),
        };
      default:
        throw new ObsRequestError(type, 204, "Unknown request type");
    }
  };
  return { request, scenes, inputs, calls, refreshed, options, programScene: () => programScene };
}
const DOLPHIN = "Faster Melee - Slippi (3.5.2) - Netplay:wxWindowNR:Slippi Dolphin.exe";
const ALL_SOURCES = Object.values(OBS_SCENE_SOURCES);

const MENU = "Dolphin:wxWindowNR:Slippi Dolphin.exe";
const GAME = "Faster Melee - Slippi (3.7.0):wxWindowNR:Slippi Dolphin.exe";

describe("the game window on a second run", () => {
  it("moves from Dolphin's menu to the game once the game window exists", async () => {
    const obs = fakeObs({ windows: [MENU] });
    await setUpObsScene(obs.request, 47826);
    expect(obs.inputs.get("MAGI Game")!.settings.window).toBe(MENU);
    obs.options.windows = [MENU, GAME];
    const again = await setUpObsScene(obs.request, 47826);
    expect(obs.inputs.get("MAGI Game")!.settings.window).toBe(GAME);
    expect(again.notes).toEqual([
      '"MAGI Game" is capturing Dolphin; if it shows the wrong window, pick another in its properties.',
    ]);
  });

  it("fills an empty game source when Dolphin was opened afterwards", async () => {
    const obs = fakeObs({ windows: [] });
    await setUpObsScene(obs.request, 47826);
    expect(obs.inputs.get("MAGI Game")!.settings.window).toBeUndefined();
    obs.options.windows = [MENU, GAME];
    await setUpObsScene(obs.request, 47826);
    expect(obs.inputs.get("MAGI Game")!.settings.window).toBe(GAME);
  });

  it("keeps the game window and any window the player pointed it at", async () => {
    const obs = fakeObs({ windows: [MENU, GAME] });
    await setUpObsScene(obs.request, 47826);
    for (const chosen of [GAME, "Project M:wxWindowNR:Dolphin.exe", "OBS Projector:Qt:obs64.exe"]) {
      obs.inputs.get("MAGI Game")!.settings.window = chosen;
      const again = await setUpObsScene(obs.request, 47826);
      expect(obs.inputs.get("MAGI Game")!.settings.window, chosen).toBe(chosen);
      expect(again.notes, chosen).toEqual([]);
    }
  });

  it("does not complain that Dolphin is closed when the source already has a window", async () => {
    const obs = fakeObs({ windows: [MENU, GAME] });
    await setUpObsScene(obs.request, 47826);
    obs.options.windows = [];
    expect((await setUpObsScene(obs.request, 47826)).notes).toEqual([]);
  });
});

describe("reloading MAGI's browser sources", () => {
  it("leaves fresh sources alone and reloads existing ones on a second run", async () => {
    const obs = fakeObs({ windows: [GAME] });
    await setUpObsScene(obs.request, 47826);
    // A source OBS has just created loads its page by itself.
    expect(obs.refreshed).toEqual([]);
    await setUpObsScene(obs.request, 47826);
    expect(obs.refreshed).toEqual(["MAGI Left sidebar", "MAGI Right sidebar", "MAGI Alerts"]);
  });

  it("reloads every source that points at MAGI and nothing else", async () => {
    const obs = fakeObs({ windows: [GAME] });
    await setUpObsScene(obs.request, 47826);
    const add = (name: string, kind: string, url?: string) =>
      obs.inputs.set(name, { kind, settings: url ? { url } : {} });
    add("Browser", "browser_source", "http://127.0.0.1:47826/stats");
    add("Hand-made record", "browser_source", "http://localhost:47826/record?panel=1");
    add("Chat", "browser_source", "https://example.com/chat");
    add("Other port", "browser_source", "http://127.0.0.1:47827/stats");
    add("Lookalike", "browser_source", "http://127.0.0.1:47826.example.com/stats");
    add("No address", "browser_source");
    add("Display Capture", "monitor_capture");
    const before = obs.calls.length;
    expect(await refreshObsOverlaySources(obs.request, 47826)).toEqual([
      "MAGI Left sidebar",
      "MAGI Right sidebar",
      "MAGI Alerts",
      "Browser",
      "Hand-made record",
    ]);
    expect(obs.refreshed).toEqual([
      "MAGI Left sidebar",
      "MAGI Right sidebar",
      "MAGI Alerts",
      "Browser",
      "Hand-made record",
    ]);
    // Reading and reloading only: nothing was created, moved or re-pointed.
    const changing = obs.calls.slice(before).filter((call) => !call.type.startsWith("Get"));
    expect(new Set(changing.map((call) => call.type))).toEqual(new Set(["PressInputPropertiesButton"]));
  });

  it("finds nothing to reload in an OBS with no MAGI sources", async () => {
    const obs = fakeObs();
    obs.inputs.set("Chat", { kind: "browser_source", settings: { url: "https://example.com/chat" } });
    expect(await refreshObsOverlaySources(obs.request, 47826)).toEqual([]);
    expect(obs.refreshed).toEqual([]);
  });
});

describe("setting up the MAGI scene in OBS", () => {
  it("creates the scene with the game underneath, the sidebars beside it and the popups on top", async () => {
    const obs = fakeObs({ windows: ["Other:Class:other.exe", DOLPHIN] });
    const result = await setUpObsScene(obs.request, 47826);

    expect(result).toMatchObject({
      sceneName: "MAGI",
      canvas: { width: 1920, height: 1080 },
      created: ["MAGI Game", "MAGI Left sidebar", "MAGI Right sidebar", "MAGI Alerts"],
      updated: [],
    });
    const items = obs.scenes.get(OBS_SCENE_NAME)!;
    // Scene items are drawn in this order, so the game is at the bottom and the popups on top.
    expect(items.map((item) => item.source)).toEqual(ALL_SOURCES);
    expect(items[0]!.transform).toEqual({
      positionX: 240,
      positionY: 0,
      alignment: 5,
      boundsType: "OBS_BOUNDS_SCALE_INNER",
      boundsAlignment: 0,
      boundsWidth: 1440,
      boundsHeight: 1080,
      rotation: 0,
    });
    expect(items[1]!.transform).toMatchObject({ positionX: 0, positionY: 0, boundsType: "OBS_BOUNDS_NONE", scaleX: 1 });
    expect(items[2]!.transform).toMatchObject({ positionX: 1680, positionY: 0 });
    expect(items[3]!.transform).toMatchObject({ positionX: 264, positionY: 24 });

    expect(obs.inputs.get("MAGI Game")).toEqual({
      kind: "window_capture",
      // Matched by executable (priority 2): Dolphin's title changes with its frame rate.
      settings: { priority: 2, cursor: false, client_area: true, window: DOLPHIN },
    });
    expect(obs.inputs.get("MAGI Left sidebar")).toEqual({
      kind: "browser_source",
      settings: { url: "http://127.0.0.1:47826/left", width: 240, height: 1080 },
    });
    expect(obs.inputs.get("MAGI Right sidebar")!.settings.url).toBe("http://127.0.0.1:47826/right");
    expect(obs.inputs.get("MAGI Alerts")!.settings).toEqual({
      url: "http://127.0.0.1:47826/alerts",
      width: 460,
      height: 330,
    });
    expect(result.notes).toEqual([
      '"MAGI Game" is capturing Dolphin; if it shows the wrong window, pick another in its properties.',
    ]);
  });

  it("touches nothing but its own scene and sources, and never switches scene", async () => {
    const obs = fakeObs({ windows: [DOLPHIN] });
    await setUpObsScene(obs.request, 47826);
    expect(obs.scenes.get("Scene")).toEqual([]);
    expect(obs.programScene()).toBe("Scene");
    const changing = obs.calls.filter((call) => !call.type.startsWith("Get"));
    expect([...new Set(changing.map((call) => call.type))].sort()).toEqual([
      "CreateInput",
      "CreateScene",
      "SetInputSettings",
      "SetSceneItemTransform",
    ]);
    for (const call of changing) {
      if (call.data?.sceneName !== undefined) expect(call.data.sceneName).toBe("MAGI");
      if (call.data?.inputName !== undefined) expect(ALL_SOURCES).toContain(call.data.inputName);
    }
  });

  it("run again, updates the same sources instead of adding copies and keeps the chosen game window", async () => {
    const obs = fakeObs({ windows: [DOLPHIN] });
    await setUpObsScene(obs.request, 47826);
    // The player picked a different window and nudged a sidebar since.
    obs.inputs.get("MAGI Game")!.settings.window = "Picked by hand:Class:Slippi Dolphin.exe";
    obs.scenes.get("MAGI")![1]!.transform.positionX = 77;

    const again = await setUpObsScene(obs.request, 50000);
    expect(again.created).toEqual([]);
    expect(again.updated).toEqual(ALL_SOURCES);
    expect(obs.scenes.get("MAGI")!.map((item) => item.source)).toEqual(ALL_SOURCES);
    expect(obs.inputs.size).toBe(4);
    expect(obs.inputs.get("MAGI Game")!.settings.window).toBe("Picked by hand:Class:Slippi Dolphin.exe");
    // A changed overlay port reaches the existing sources, and the layout is put back.
    expect(obs.inputs.get("MAGI Left sidebar")!.settings.url).toBe("http://127.0.0.1:50000/left");
    expect(obs.scenes.get("MAGI")![1]!.transform.positionX).toBe(0);
    expect(again.notes).toEqual([]);
    expect(obsSceneSetupText(again)).toBe(
      'Updated the "MAGI" scene in OBS (1920 × 1080). Switch to it in OBS when you are ready.',
    );
  });

  it("puts back a source the player removed from the scene", async () => {
    const obs = fakeObs({ windows: [DOLPHIN] });
    await setUpObsScene(obs.request, 47826);
    const scene = obs.scenes.get("MAGI")!;
    scene.splice(
      scene.findIndex((item) => item.source === "MAGI Alerts"),
      1,
    );
    await setUpObsScene(obs.request, 47826);
    expect(
      obs.scenes
        .get("MAGI")!
        .map((item) => item.source)
        .sort(),
    ).toEqual([...ALL_SOURCES].sort());
    expect(obs.inputs.size).toBe(4);
  });

  it("says what to do when Dolphin is not open", async () => {
    const obs = fakeObs({ windows: ["Other:Class:other.exe"] });
    const result = await setUpObsScene(obs.request, 47826);
    expect(obs.inputs.get("MAGI Game")!.settings.window).toBeUndefined();
    expect(result.notes).toEqual([
      `Dolphin is not open, so "MAGI Game" is empty: start the game and press the button again, or choose the window in the source's properties.`,
    ]);
    expect(obsSceneSetupText(result)).toContain('Set up the "MAGI" scene in OBS (1920 × 1080).');
  });

  it("leaves the game capture to the player when OBS has no Window Capture", async () => {
    const obs = fakeObs({ kinds: ["browser_source"] });
    const result = await setUpObsScene(obs.request, 47826);
    expect(result.created).toEqual(["MAGI Left sidebar", "MAGI Right sidebar", "MAGI Alerts"]);
    expect(result.notes).toEqual(["This OBS has no Window Capture, so add your own capture of the game to the scene."]);
  });

  it("adds no sidebars on a canvas with no room for them", async () => {
    const obs = fakeObs({ canvas: [1440, 1080], windows: [DOLPHIN] });
    const result = await setUpObsScene(obs.request, 47826);
    expect(result.created).toEqual(["MAGI Game", "MAGI Alerts"]);
    expect(result.notes).toContain("This canvas leaves no room beside a 4:3 game, so no sidebars were added.");
  });

  it("stops before changing anything when OBS has no Browser Source", async () => {
    const obs = fakeObs({ kinds: ["window_capture"] });
    await expect(setUpObsScene(obs.request, 47826)).rejects.toThrow("no Browser Source");
    expect(obs.scenes.has("MAGI")).toBe(false);
    expect(obs.inputs.size).toBe(0);
  });

  it("passes on a failure OBS reports instead of hiding it", async () => {
    const obs = fakeObs({ windows: [DOLPHIN] });
    const failing = async (type: string, data?: Record<string, unknown>) => {
      if (type === "SetSceneItemTransform")
        throw new ObsRequestError(type, 402, "The field `boundsWidth` is out of range");
      return obs.request(type, data);
    };
    await expect(setUpObsScene(failing, 47826)).rejects.toThrow("boundsWidth");
  });
});
