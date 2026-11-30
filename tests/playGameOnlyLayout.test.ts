import { describe, expect, it } from "vitest";
import { MIN_GAME_ONLY_PANEL_WIDTH, gameOnlyLayout, gameOnlySingleSide } from "../src/playGameOnlyLayout";

describe("fullscreen side space", () => {
  it.each([
    [1920, 1080, 1440, 240],
    [2560, 1440, 1920, 320],
    [3440, 1440, 1920, 760],
    [1280, 720, 960, 160],
  ])("uses existing side bars at %s×%s without shrinking the game", (width, height, gameWidth, gutter) => {
    const pinned = gameOnlyLayout(width!, height!, "visible");
    expect(pinned.gameWidth).toBe(gameWidth);
    expect(pinned.gutter).toBe(gutter);
    expect(pinned.bars).toBe("both");
    expect(pinned.barWidth).toBe(gutter);
    expect(pinned.autoHide).toBe(false);
    expect(pinned.gameHeight).toBe(height);
    expect(gameOnlyLayout(width!, height!, "auto-hide").gameWidth).toBe(pinned.gameWidth);
    expect(gameOnlyLayout(width!, height!, "auto-hide").autoHide).toBe(true);
  });
  // 16:10 and 3:2 screens: half the unused width is under the readable
  // minimum, all of it is not. 1707×1067 is a 2560×1600 panel at 150% scaling,
  // where the panels used to disappear without notice.
  it.each([
    [1707, 1067],
    [1900, 1200],
    [1536, 960],
    [1440, 900],
    [1280, 800],
    [1504, 1003],
  ])("gives one bar all the unused width at %s×%s instead of hiding the panels", (width, height) => {
    const pinned = gameOnlyLayout(width!, height!, "visible");
    expect(pinned.gutter).toBeLessThan(MIN_GAME_ONLY_PANEL_WIDTH);
    expect(pinned.bars).toBe("single");
    expect(pinned.autoHide).toBe(false);
    // The game keeps the full screen height; the bar is exactly what is left.
    expect(pinned.gameHeight).toBeCloseTo(height!, 6);
    expect(pinned.barWidth).toBeCloseTo(width! - (height! * 4) / 3, 6);
    expect(pinned.barWidth).toBeGreaterThanOrEqual(MIN_GAME_ONLY_PANEL_WIDTH);
    expect(pinned.gameWidth + pinned.barWidth).toBeCloseTo(width!, 6);
    // The saved preference still wins: auto-hide stays hidden on these screens.
    expect(gameOnlyLayout(width!, height!, "auto-hide").autoHide).toBe(true);
  });
  it("splits into two bars exactly when each half reaches the minimum", () => {
    expect(gameOnlyLayout(1920, 1200, "visible")).toMatchObject({ bars: "both", gutter: 160, barWidth: 160 });
    expect(gameOnlyLayout(1919, 1200, "visible")).toMatchObject({ bars: "single", barWidth: 319 });
  });
  it("uses edge reveal when a 4:3 screen or narrow bars cannot fit readable panels", () => {
    expect(gameOnlyLayout(1024, 768, "visible")).toEqual({
      gameWidth: 1024,
      gameHeight: 768,
      gutter: 0,
      bars: "none",
      barWidth: 0,
      autoHide: true,
    });
    // 133px in total is too narrow even as one bar.
    expect(gameOnlyLayout(1200, 800, "visible")).toMatchObject({ bars: "none", barWidth: 0, autoHide: true });
    expect(gameOnlyLayout(1759, 1200, "visible")).toMatchObject({ bars: "none", autoHide: true });
    expect(gameOnlyLayout(1760, 1200, "visible")).toMatchObject({ bars: "single", barWidth: 160, autoHide: false });
    expect(gameOnlyLayout(800, 1200, "visible").gutter).toBe(0);
    expect(gameOnlyLayout(800, 1200, "visible").bars).toBe("none");
  });
  it("does not produce invalid geometry before a viewport has been measured", () => {
    expect(gameOnlyLayout(NaN, Infinity, "visible")).toEqual({
      gameWidth: 0,
      gameHeight: 0,
      gutter: 0,
      bars: "none",
      barWidth: 0,
      autoHide: true,
    });
  });
  it("puts the single bar on the left only when every module is in the left sidebar", () => {
    expect(gameOnlySingleSide(3, 0)).toBe("left");
    expect(gameOnlySingleSide(0, 3)).toBe("right");
    expect(gameOnlySingleSide(2, 1)).toBe("right");
    expect(gameOnlySingleSide(0, 0)).toBe("right");
  });
});
