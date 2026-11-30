import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadConfig, saveConfig, type Config } from "../src/config";
import { registerConfigHandlers } from "../src/main/handlers/config";
import type { SafeHandleFn } from "../src/main/ipc";

vi.mock("../src/config", () => ({ loadConfig: vi.fn(), saveConfig: vi.fn() }));

describe("config IPC handlers", () => {
  const handlers = new Map<string, Parameters<SafeHandleFn>[1]>();
  const stored = {
    targetPlayer: "TestPlayer",
    apiKeys: { openai: "test-openai-secret", anthropic: "test-anthropic-secret", gemini: "" },
  } as Config;

  beforeEach(() => {
    vi.resetAllMocks();
    handlers.clear();
    registerConfigHandlers((channel, handler) => handlers.set(channel, handler));
    vi.mocked(loadConfig).mockReturnValue(stored);
    vi.mocked(saveConfig).mockReturnValue(stored);
  });

  it.each(["config:load", "config:save"])("%s returns key-presence flags without modifying stored keys", (channel) => {
    const result = handlers.get(channel)!(undefined as never, { theme: "test" });
    expect(result).toEqual({ targetPlayer: "TestPlayer", apiKeys: { openai: true, anthropic: true } });
    expect(stored.apiKeys.openai).toBe("test-openai-secret");
    expect(stored.apiKeys.anthropic).toBe("test-anthropic-secret");
  });

  it("passes key updates to persistence and redacts the merged result", () => {
    const update = { apiKeys: { openai: "replacement-test-secret" } };
    vi.mocked(saveConfig).mockReturnValue({ ...stored, apiKeys: { ...stored.apiKeys, ...update.apiKeys } });
    const result = handlers.get("config:save")!(undefined as never, update);
    expect(saveConfig).toHaveBeenCalledWith(update);
    expect(result.apiKeys).toEqual({ openai: true, anthropic: true });
    expect(JSON.stringify(result)).not.toContain("secret");
  });

  it("propagates persistence errors", () => {
    vi.mocked(saveConfig).mockImplementation(() => {
      throw new Error("Write failed");
    });
    expect(() => handlers.get("config:save")!(undefined as never, {})).toThrow("Write failed");
  });

  it.each(["config:load", "config:save"])(
    "%s returns a presence flag for the OBS password, never the password",
    (channel) => {
      const withPassword = { ...stored, obsRemotePassword: "test-obs-secret" } as Config;
      vi.mocked(loadConfig).mockReturnValue(withPassword);
      vi.mocked(saveConfig).mockReturnValue(withPassword);
      const result = handlers.get(channel)!(undefined as never, {});
      expect(result.obsRemotePassword).toBe(true);
      expect(JSON.stringify(result)).not.toContain("test-obs-secret");

      const without = { ...stored, obsRemotePassword: null } as Config;
      vi.mocked(loadConfig).mockReturnValue(without);
      vi.mocked(saveConfig).mockReturnValue(without);
      expect(handlers.get(channel)!(undefined as never, {}).obsRemotePassword).toBeNull();
    },
  );

  it("stores an OBS password only when it is text, and clears it on empty text or null", () => {
    const save = (config: unknown) => {
      vi.mocked(saveConfig).mockClear();
      handlers.get("config:save")!(undefined as never, config);
      return vi.mocked(saveConfig).mock.calls[0]![0];
    };
    expect(save({ obsRemotePassword: "new-secret" })).toEqual({ obsRemotePassword: "new-secret" });
    expect(save({ obsRemotePassword: "" })).toEqual({ obsRemotePassword: null });
    expect(save({ obsRemotePassword: null })).toEqual({ obsRemotePassword: null });
    // The presence flag the renderer was given must never be written back as the password.
    expect(save({ obsRemotePassword: true, obsRemotePort: 4460 })).toEqual({ obsRemotePort: 4460 });
    expect(save({ obsRemotePassword: 1234 })).toEqual({});
    expect(save({ obsRemotePassword: { length: 3 } })).toEqual({});
  });

  it("announces which fields were saved to main-process consumers", async () => {
    const { subscribeLiveFeed } = await import("../src/main/liveFeed");
    const seen: unknown[] = [];
    const off = subscribeLiveFeed((event) => seen.push(event));
    handlers.get("config:save")!(undefined as never, { obsOverlayEnabled: true, obsOverlayPort: 5000 });
    off();
    expect(seen).toEqual([{ type: "configSaved", keys: ["obsOverlayEnabled", "obsOverlayPort"] }]);
  });
});
