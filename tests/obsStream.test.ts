import http from "http";
import { afterEach, describe, expect, it } from "vitest";
import type { CornermanLiveEvent } from "../src/cornermanLiveEvents";
import { ALL_LIVE_STAT_IDS, type CornermanLiveSnapshot } from "../src/cornermanLiveStats";
import { ObsOverlayServer } from "../src/main/obsOverlayServer";
import {
  EMPTY_OBS_OVERLAY_STATE,
  OBS_INPUT_MODULES,
  OBS_MOMENT_EVENTS,
  OBS_OVERLAY_EVENT_NAMES,
  OBS_OVERLAY_MODULES,
  OBS_SIDEBAR_DESIGN_WIDTH,
  OBS_SIDEBAR_HIDDEN_PANELS,
  addObsAlert,
  obsAlertText,
  obsAlertTone,
  obsSetHasContent,
  obsShowsInputs,
  obsSidebars,
  obsVisibleSidebarPanels,
  parseObsAlertLevel,
  shouldShowObsAlert,
  type ObsOverlayState,
  type ObsSidebars,
} from "../src/obsOverlay";
import { PLAY_PANELS, playPreset, type PlayLayout, type PlayPanel } from "../src/playMode";
import { PLAY_RECENT_FORM_KEYS, playRecentFormView } from "../src/playRecentForm";

const alert = (over: Partial<CornermanLiveEvent> = {}): CornermanLiveEvent => ({
  id: "ken-combo:0:900:300",
  type: "ken-combo",
  title: "Ken Combo",
  body: "You hit THEM: fair -> fair -> dair, 38% from 62%.",
  timestamp: "0:05",
  frame: 900,
  actorTag: "ME",
  actorCharacter: "Marth",
  actorIsTarget: true,
  victimTag: "THEM",
  victimCharacter: "Fox",
  victimIsTarget: false,
  importance: "high",
  ...over,
});
function layout(over: Partial<PlayLayout> = {}): PlayLayout {
  return {
    ...playPreset("coaching"),
    left: { panels: ["record", "notes", "set", "stats", "inputs"], width: 250, collapsed: false },
    right: { panels: ["coaching", "oracle", "focus", "trends"], width: 290, collapsed: false },
    ...over,
  };
}
function snapshot(over: Partial<CornermanLiveSnapshot> = {}): CornermanLiveSnapshot {
  const stats = ALL_LIVE_STAT_IDS.map((id) => ({ id, value: 0, count: 0, total: 0 }));
  return {
    gameKey: "game.slp",
    phase: "live",
    latestFrame: 600,
    elapsedSeconds: 10,
    baseline: null,
    players: [
      { playerIndex: 0, tag: "ME", character: "Marth", isTarget: true, stats },
      { playerIndex: 1, tag: "THEM", character: "Fox", isTarget: false, stats },
    ],
    ...over,
  };
}
const sidebars = (over: Partial<PlayLayout> = {}): ObsSidebars => obsSidebars(layout(over), "all");
const state = (over: Partial<ObsOverlayState> = {}): ObsOverlayState => ({
  ...EMPTY_OBS_OVERLAY_STATE,
  sidebars: sidebars(),
  ...over,
});

describe("stream sidebars", () => {
  it("keeps Play Mode's modules and order, minus the Oracle and the notebook", () => {
    expect(sidebars()).toEqual({
      left: { panels: ["record", "set", "stats", "inputs"] },
      right: { panels: ["coaching", "focus", "trends"] },
      liveAlerts: "all",
    });
    expect(OBS_SIDEBAR_HIDDEN_PANELS).toEqual(["oracle", "notes"]);
  });

  it("leaves out a module folded to its title", () => {
    const folded = sidebars({ collapsedPanels: ["stats", "focus"] });
    expect(folded.left.panels).toEqual(["record", "set", "inputs"]);
    expect(folded.right.panels).toEqual(["coaching", "trends"]);
  });

  it("is drawn for one fixed width, however wide the sidebar is in the window", () => {
    const wide = layout();
    wide.right = { ...wide.right, width: 380 };
    expect(obsSidebars(wide, "all")).toEqual(sidebars());
    // Close to the 240-pixel bar it is meant for, so text is drawn near its designed size.
    expect(OBS_SIDEBAR_DESIGN_WIDTH).toBe(250);
    expect(OBS_OVERLAY_MODULES.left.width / OBS_SIDEBAR_DESIGN_WIDTH).toBeGreaterThan(0.9);
  });

  it("still serves a sidebar that is hidden in the window", () => {
    const hidden = layout();
    hidden.left = { ...hidden.left, collapsed: true };
    expect(obsSidebars(hidden, "high").left.panels).toEqual(["record", "set", "stats", "inputs"]);
    expect(obsSidebars(hidden, "high").liveAlerts).toBe("high");
  });

  it("covers every Play Mode module: each is either shown or deliberately hidden", () => {
    const everything = layout({
      left: { panels: Object.keys(PLAY_PANELS) as PlayPanel[], width: 250, collapsed: false },
      right: { panels: [], width: 290, collapsed: false },
    });
    const full: ObsOverlayState = {
      ...EMPTY_OBS_OVERLAY_STATE,
      sidebars: obsSidebars(everything, "all"),
      record: { wins: 1, losses: 0, undecided: 0, streak: null, since: "", fromReset: false, identified: true },
      set: { active: true, opponentTag: "THEM", wins: 1, losses: 0, gamesCount: 1 },
      stats: snapshot(),
      statIds: ["lCancelRate"],
      focus: "Stay patient",
      trends: { caption: "Last 10 games", rows: [] },
      card: { text: "Adjust", gameNumber: 1, opponentTag: "THEM" },
    };
    const shown = obsVisibleSidebarPanels("left", full, 0);
    // A module added to Play Mode later fails here until the overlay decides what to do with it.
    expect([...shown, ...OBS_SIDEBAR_HIDDEN_PANELS].sort()).toEqual(Object.keys(PLAY_PANELS).sort());
  });

  it("shows only the modules that have something to show", () => {
    // Before anything has arrived: just the controller, which is always drawable.
    expect(obsVisibleSidebarPanels("left", state(), 0)).toEqual(["inputs"]);
    expect(obsVisibleSidebarPanels("right", state(), 0)).toEqual([]);
    // No sidebars known yet: nothing at all.
    expect(obsVisibleSidebarPanels("left", EMPTY_OBS_OVERLAY_STATE, 3)).toEqual([]);

    const record = { wins: 0, losses: 0, undecided: 0, streak: null, since: "", fromReset: false, identified: true };
    expect(obsVisibleSidebarPanels("left", state({ record }), 0)).toEqual(["record", "inputs"]);
    expect(obsVisibleSidebarPanels("left", state({ stats: snapshot(), statIds: ["rolls"] }), 0)).toEqual([
      "stats",
      "inputs",
    ]);
    // Stats chosen on the address win over the ones chosen in Play Mode; none chosen means no module.
    expect(obsVisibleSidebarPanels("left", state({ stats: snapshot(), statIds: [] }), 0)).toEqual(["inputs"]);
    expect(obsVisibleSidebarPanels("left", state({ stats: snapshot(), statIds: [] }), 0, ["rolls"])).toEqual([
      "stats",
      "inputs",
    ]);

    expect(obsVisibleSidebarPanels("right", state({ focus: "Dash back" }), 0)).toEqual(["focus"]);
    expect(obsVisibleSidebarPanels("right", state({ trends: { caption: "c", rows: [] } }), 0)).toEqual(["trends"]);
    // Cornerman appears for an alert or a finished adjustment, and for nothing else.
    expect(obsVisibleSidebarPanels("right", state(), 1)).toEqual(["coaching"]);
    expect(
      obsVisibleSidebarPanels("right", state({ card: { text: "x", gameNumber: 2, opponentTag: "THEM" } }), 0),
    ).toEqual(["coaching"]);
  });

  it("shows the set only for a live session with an opponent or a game in progress", () => {
    const set = { active: true, opponentTag: "THEM", wins: 2, losses: 1, gamesCount: 3 };
    expect(obsSetHasContent({ set, stats: null })).toBe(true);
    expect(obsSetHasContent({ set: { ...set, opponentTag: null }, stats: snapshot() })).toBe(true);
    expect(obsSetHasContent({ set: { ...set, opponentTag: null }, stats: null })).toBe(false);
    // A stopped session shows nothing, even though the last opponent is still known.
    expect(obsSetHasContent({ set: { ...set, active: false }, stats: snapshot() })).toBe(false);
    expect(obsSetHasContent({ set: null, stats: snapshot() })).toBe(false);
  });

  it("keeps reading Dolphin only while a connected source is drawing the controller", () => {
    const none = { record: 0, inputs: 0, set: 0, stats: 0, alerts: 0, left: 0, right: 0 };
    const both = sidebars();
    expect(obsShowsInputs(none, both)).toBe(false);
    expect(obsShowsInputs({ ...none, inputs: 1 }, null)).toBe(true);
    // The left sidebar holds the input display; the right one does not.
    expect(obsShowsInputs({ ...none, left: 1 }, both)).toBe(true);
    expect(obsShowsInputs({ ...none, right: 2, record: 1, alerts: 1 }, both)).toBe(false);
    expect(obsShowsInputs({ ...none, left: 1 }, sidebars({ collapsedPanels: ["inputs"] }))).toBe(false);
    expect(obsShowsInputs({ ...none, left: 1 }, null)).toBe(false);
  });

  it("is listed at the bar size beside a 4:3 game on a 1080p canvas", () => {
    // 1920 − 1080 × 4 / 3 = 480 pixels of bars, half on each side.
    expect((1920 - (1080 * 4) / 3) / 2).toBe(240);
    for (const side of ["left", "right"] as const)
      expect(OBS_OVERLAY_MODULES[side]).toMatchObject({ width: 240, height: 1080 });
  });
});

describe("recent form rows", () => {
  const hub = {
    sample: { currentGames: 10, baselineGames: 10 },
    metrics: [
      { key: "neutralWinRate", label: "Neutral", current: 0.5239, baseline: 0.4811 },
      { key: "conversionRate", label: "Conversion", current: 0.7, baseline: 0.6 },
      { key: "avgDamagePerOpening", label: "Damage / opening", current: 31.24, baseline: 28.66 },
      { key: "openingsPerKill", label: "Openings / kill", current: 4.56, baseline: null },
      { key: "lCancelRate", label: "L-cancel", current: 0.84, baseline: 0.795 },
    ],
  };

  it("prints the four measures the module shows, rates as percentages", () => {
    expect(playRecentFormView(hub)).toEqual({
      caption: "Last 10 games vs the previous 10",
      rows: [
        { key: "neutralWinRate", label: "Neutral", value: "52.4%", previous: "48.1%" },
        { key: "avgDamagePerOpening", label: "Damage / opening", value: "31.2", previous: "28.7" },
        { key: "openingsPerKill", label: "Openings / kill", value: "4.6", previous: null },
        { key: "lCancelRate", label: "L-cancel", value: "84.0%", previous: "79.5%" },
      ],
    });
    expect(PLAY_RECENT_FORM_KEYS).not.toContain("conversionRate");
  });

  it("says the baseline is pending instead of comparing against nothing", () => {
    const view = playRecentFormView({ ...hub, sample: { currentGames: 4, baselineGames: 0 } });
    expect(view!.caption).toBe("Last 4 games · baseline pending");
  });

  it("has nothing to show with no games on record", () => {
    expect(playRecentFormView({ sample: { currentGames: 0, baselineGames: 0 }, metrics: hub.metrics })).toBeNull();
    expect(playRecentFormView(null)).toBeNull();
    expect(playRecentFormView(undefined)).toBeNull();
  });
});

describe("alerts on a stream", () => {
  it("names the player by tag where the app says You", () => {
    expect(obsAlertText(alert())).toEqual({
      title: "Ken Combo",
      body: "ME hit THEM: fair -> fair -> dair, 38% from 62%.",
    });
    // The player is the victim: "You" is the victim's tag.
    expect(
      obsAlertText(
        alert({
          body: "THEM took You's stock from 12%.",
          actorTag: "THEM",
          actorIsTarget: false,
          victimTag: "ME",
          victimIsTarget: true,
        }),
      ).body,
    ).toBe("THEM took ME's stock from 12%.");
  });

  it("falls back to the character when the replay carries no tag", () => {
    expect(obsAlertText(alert({ actorTag: "" })).body).toBe("Marth hit THEM: fair -> fair -> dair, 38% from 62%.");
  });

  it("changes nothing else: no player tracked, or a word that only contains You", () => {
    const untracked = alert({ actorIsTarget: false, victimIsTarget: false, body: "You hit THEM." });
    expect(obsAlertText(untracked).body).toBe("You hit THEM.");
    expect(obsAlertText(alert({ body: "Young Link hit Yoshi. Your stock." })).body).toBe(
      "Young Link hit Yoshi. Your stock.",
    );
    // Alerts about one player (no victim) keep working.
    expect(
      obsAlertText(alert({ type: "shield-break", body: "You got shield broken at 1:02.", victimIsTarget: null })).body,
    ).toBe("ME got shield broken at 1:02.");
  });

  it("colors an alert by whether it is good news for the tracked player", () => {
    expect(obsAlertTone(alert())).toBe("good");
    expect(obsAlertTone(alert({ actorIsTarget: false }))).toBe("bad");
    expect(obsAlertTone(alert({ type: "stitch-face" }))).toBe("good");
    // These two name the player it happened to as the actor.
    expect(obsAlertTone(alert({ type: "self-destruct" }))).toBe("bad");
    expect(obsAlertTone(alert({ type: "shield-break" }))).toBe("bad");
    expect(obsAlertTone(alert({ type: "self-destruct", actorIsTarget: false }))).toBe("good");
    expect(obsAlertTone(alert({ type: "shield-break", actorIsTarget: false }))).toBe("good");
  });

  it("pops up highlights by default and everything on ?level=all", () => {
    expect(parseObsAlertLevel(null)).toBe("high");
    expect(parseObsAlertLevel("")).toBe("high");
    expect(parseObsAlertLevel("ALL")).toBe("high");
    expect(parseObsAlertLevel("all")).toBe("all");
    expect(shouldShowObsAlert(alert(), "high")).toBe(true);
    expect(shouldShowObsAlert(alert({ importance: "info" }), "high")).toBe(false);
    expect(shouldShowObsAlert(alert({ importance: "info" }), "all")).toBe(true);
  });

  it("keeps the newest alerts, in the order each overlay stacks them", () => {
    const item = (id: string) => ({ id });
    let popups: { id: string }[] = [];
    for (const id of ["a", "b", "c", "d"]) popups = addObsAlert(popups, item(id), 3, "oldest-first");
    expect(popups.map((a) => a.id)).toEqual(["b", "c", "d"]);
    let listed: { id: string }[] = [];
    for (const id of ["a", "b", "c", "d", "e"]) listed = addObsAlert(listed, item(id), 4, "newest-first");
    expect(listed.map((a) => a.id)).toEqual(["e", "d", "c", "b"]);
  });

  it("shows an alert once: the same id replaces the one on screen", () => {
    const first = { id: "a", n: 1 };
    const again = { id: "a", n: 2 };
    expect(addObsAlert([first, { id: "b", n: 1 }], again, 3, "oldest-first")).toEqual([{ id: "b", n: 1 }, again]);
    expect(addObsAlert([{ id: "b", n: 1 }, first], again, 3, "newest-first")).toEqual([again, { id: "b", n: 1 }]);
  });
});

// ── Over real loopback HTTP ───────────────────────────────────────────

function openStream(port: number, module: string) {
  let text = "";
  const req = http.get({ host: "127.0.0.1", port, path: `/events?module=${module}` }, (res) => {
    res.setEncoding("utf8");
    res.on("data", (chunk: string) => (text += chunk));
  });
  req.on("error", () => {});
  return {
    text: () => text,
    close: () => req.destroy(),
    untilText: async (needle: string) => {
      const deadline = Date.now() + 3000;
      while (!text.includes(needle)) {
        if (Date.now() > deadline) throw new Error(`Timed out waiting for ${needle}. Stream so far:\n${text}`);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    },
  };
}

describe("OBS overlay server: states and moments", () => {
  const cleanup: (() => unknown)[] = [];
  afterEach(async () => {
    for (const step of cleanup.splice(0).reverse()) await step();
  });
  async function start() {
    const server = new ObsOverlayServer({ staticDir: __dirname, onStatus: () => {} });
    cleanup.push(() => server.stop());
    await server.start(0);
    const status = server.getStatus();
    if (status.phase !== "listening") throw new Error("Server did not start");
    const wait = async (count: number) => {
      const deadline = Date.now() + 3000;
      while (server.clientCount() !== count) {
        if (Date.now() > deadline) throw new Error("Timed out waiting for sources");
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    };
    return { server, port: status.port, wait };
  }

  it("treats inputs and alerts as moments and everything else as state", () => {
    expect([...OBS_MOMENT_EVENTS].sort()).toEqual(["alert", "input"]);
    expect([...OBS_INPUT_MODULES].sort()).toEqual(["inputs", "left", "right"]);
    // Every event the page listens for has a name the server knows.
    expect(new Set(OBS_OVERLAY_EVENT_NAMES).size).toBe(OBS_OVERLAY_EVENT_NAMES.length);
  });

  it("replays the layout, focus, form and adjustment to a sidebar that connects later, but never an old alert", async () => {
    const { server, port } = await start();
    const card = { text: "Hold shield.", gameNumber: 2, opponentTag: "THEM" };
    server.publish("sidebars", sidebars());
    server.publish("focus", "Dash back");
    server.publish("trends", { caption: "Last 10 games", rows: [] });
    server.publish("card", card);
    server.publish("alert", alert({ id: "old" }));
    const stream = openStream(port, "right");
    cleanup.push(stream.close);
    await stream.untilText("event: card");
    expect(stream.text()).toContain(`event: sidebars\ndata: ${JSON.stringify(sidebars())}\n\n`);
    expect(stream.text()).toContain('event: focus\ndata: "Dash back"\n\n');
    expect(stream.text()).toContain("event: trends\n");
    expect(stream.text()).toContain(`event: card\ndata: ${JSON.stringify(card)}\n\n`);
    expect(stream.text()).not.toContain("event: alert\n");
  });

  it("sends a new alert to every source and clears the adjustment with null", async () => {
    const { server, port, wait } = await start();
    const popups = openStream(port, "alerts");
    const record = openStream(port, "record");
    cleanup.push(popups.close, record.close);
    await wait(2);
    server.publish("alert", alert({ id: "new" }));
    server.publish("card", null);
    await popups.untilText("event: card\ndata: null");
    await record.untilText("event: card\ndata: null");
    expect(popups.text()).toContain('"id":"new"');
    expect(record.text()).toContain('"id":"new"');
  });

  it("sends controller samples to sidebars as well as the input display, and to nothing else", async () => {
    const { server, port, wait } = await start();
    const streams = {
      inputs: openStream(port, "inputs"),
      left: openStream(port, "left"),
      right: openStream(port, "right"),
      alerts: openStream(port, "alerts"),
      stats: openStream(port, "stats"),
    };
    cleanup.push(...Object.values(streams).map((stream) => stream.close));
    await wait(5);
    server.publish("input", [
      {
        frame: 7,
        playerIndex: 0,
        physicalButtons: 256,
        joystickX: 0,
        joystickY: 0,
        cStickX: 0,
        cStickY: 0,
        physicalLTrigger: 0,
        physicalRTrigger: 0,
      },
    ]);
    server.publish("focus", "marker");
    for (const stream of Object.values(streams)) await stream.untilText('"marker"');
    for (const name of ["inputs", "left", "right"] as const)
      expect(streams[name].text(), name).toContain("event: input\n");
    for (const name of ["alerts", "stats"] as const) expect(streams[name].text(), name).not.toContain("event: input\n");
  });
});
